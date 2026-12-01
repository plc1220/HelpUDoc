import express, { Router } from 'express';
import { z } from 'zod';
import { HttpError } from '../errors';
import { MeetingRecordingService, chunkBytes, maxAudioBytes } from '../services/meetingRecordingService';
import type { WorkspaceService } from '../services/workspaceService';

export function meetingRecordings(service: MeetingRecordingService, workspaces: WorkspaceService) {
  const router = Router({ mergeParams: true });
  router.use('/:id', async (req, res, next) => {
    try {
      const { workspaceId, id } = req.params as { workspaceId: string; id: string };
      if (!req.userContext) throw new HttpError(401, 'Sign in to access recordings.');
      if (!z.string().uuid().safeParse(id).success) throw new HttpError(400, 'Invalid recording ID.');
      const { workspace } = await workspaces.ensureMembership(workspaceId, req.userContext.userId, {
        requireEdit: req.method !== 'GET',
      });
      if (workspace.visibility === 'team')
        throw new HttpError(403, 'Open a private workspace to access meeting recordings.');
      res.locals.meeting = { id, workspaceId, owner: req.userContext.userId };
      res.setHeader('Cache-Control', 'no-store');
      next();
    } catch (error) {
      next(error);
    }
  });
  router.post('/:id/start', async (req, res) => {
    const { id, workspaceId, owner } = res.locals.meeting;
    const language = z.enum(['en', 'ms', 'auto']).parse(req.body?.language);
    await service.start(id, workspaceId, owner, language);
    res.sendStatus(204);
  });
  router.put(
    '/:id/chunks/:seq',
    express.raw({ type: 'application/octet-stream', limit: chunkBytes }),
    async (req, res) => {
      const { id, workspaceId, owner } = res.locals.meeting;
      const seq = z.coerce
        .number()
        .int()
        .min(0)
        .max(Math.ceil(maxAudioBytes / chunkBytes) - 1)
        .parse(req.params.seq);
      const data = req.body;
      if (
        !Buffer.isBuffer(data) ||
        !data.length ||
        data.length % 2 ||
        seq * chunkBytes + data.length > maxAudioBytes
      )
        throw new HttpError(400, 'Invalid audio chunk.');
      await service.append(id, workspaceId, owner, seq, data);
      res.sendStatus(204);
    },
  );
  router.post('/:id/finish', async (req, res) => {
    const { id, workspaceId, owner } = res.locals.meeting;
    const bytes = z.number().int().positive().max(maxAudioBytes).multipleOf(2).parse(req.body?.bytes);
    res.json(await service.complete(id, workspaceId, owner, bytes));
  });
  router.delete('/:id', async (_req, res) => {
    const { id, workspaceId, owner } = res.locals.meeting;
    await service.discard(id, workspaceId, owner);
    res.sendStatus(204);
  });
  router.get('/:id', async (_req, res) => {
    const { id, workspaceId } = res.locals.meeting;
    const m = await service.getVisible(id, workspaceId);
    res.json({ state: m.state, draft: m.draft, transcriptId: m.transcriptId });
  });
  router.post('/:id/retry', async (_req, res) => {
    const { id, workspaceId } = res.locals.meeting;
    await service.getVisible(id, workspaceId);
    await service.retry(id, workspaceId);
    res.sendStatus(204);
  });
  router.post('/:id/transcript', async (req, res) => {
    const { id, workspaceId, owner } = res.locals.meeting;
    const text = z.string().trim().min(1).max(500000).parse(req.body?.text);
    res.json(await service.save(id, workspaceId, owner, text));
  });
  const errors: express.ErrorRequestHandler = (error, _req, res, _next) => {
    const status =
      error instanceof HttpError ? error.statusCode : error instanceof z.ZodError ? 400 : error.status || 500;
    res
      .status(status)
      .json({
        error:
          error instanceof HttpError
            ? error.message
            : status === 400
              ? 'Invalid recording request.'
              : 'Recording request failed.',
      });
  };
  router.use(errors);
  return router;
}
