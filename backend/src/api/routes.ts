import notificationRoutes from './notifications';
import { NotificationService } from '../services/notificationService';
import { Router } from 'express';
import agentRoutes from './agent';
import authRoutes from './auth';
import workspaceRoutes from './workspaces';
import workspaceCollaborationRoutes from './workspaceCollaboration';
import internalAgentRoutes from './internalAgent';
import { meetingRecordings } from './meetingRecordings';
import { MeetingRecordingService } from '../services/meetingRecordingService';
import fileRoutes from './files';
import conversationRoutes from './conversations';
import scheduleRoutes from './schedules';
import calendarRoutes from './calendar';
import calendarProposalRoutes from './calendarProposals';
import calendarTelemetryRoutes from './calendarTelemetry';
import calendarActivityRoutes from './calendarActivity';
import { CalendarProposalService } from '../services/calendarProposalService';
import { CalendarService } from '../services/calendarService';
import { CalendarReviewFollowUpService } from '../services/calendarReviewFollowUpService';
import settingsRoutes from './settings';
import knowledgeRoutes from './knowledge';
import knowledgeCatalogRoutes from './knowledgeCatalog';
import knowledgeBaseRoutes from './knowledgeBases';
import usersRoutes from './users';
import adminWorkspaceRoutes from './adminWorkspaces';
import settingsReflectionRoutes from './settingsReflections';
import governanceRoutes from './governance';
import meMemoryRoutes from './meMemory';
import { requireSystemAdmin } from '../middleware/adminOnly';
import { DatabaseService } from '../services/databaseService';
import { WorkspaceService } from '../services/workspaceService';
import { WorkspacePublicationService } from '../services/workspacePublicationService';
import { WorkspaceCollaborationService } from '../services/workspaceCollaborationService';
import { WorkspaceTeamChatAgentService } from '../services/workspaceTeamChatAgentService';
import { FileService } from '../services/fileService';
import { FileStatusService } from '../services/fileStatusService';
import { FilePublicationService } from '../services/filePublicationService';
import { ConversationService } from '../services/conversationService';
import { UserService } from '../services/userService';
import { KnowledgeService } from '../services/knowledgeService';
import { KnowledgeBaseService } from '../services/knowledgeBaseService';
import { DailyReflectionService } from '../services/dailyReflectionService';
import { UserMemoryService } from '../services/userMemoryService';
import { UserOAuthTokenService } from '../services/userOAuthTokenService';
import { GoogleOAuthService } from '../services/googleOAuthService';
import { ScheduleService } from '../services/scheduleService';
import { configureAgentRunServices } from '../services/agentRunService';
import { SkillGovernanceService } from '../services/governance/skillGovernanceService';
import { registerSkillBuilderRoutes } from './settings/skillBuilder';

export default function(
  dbService: DatabaseService,
  userService: UserService,
  skillGovernanceService: SkillGovernanceService,
) {
  const router = Router();
  const workspaceService = new WorkspaceService(dbService);
  const workspacePublicationService = new WorkspacePublicationService(dbService, workspaceService);
  const fileService = new FileService(dbService, workspaceService);
  const recordings = new MeetingRecordingService(dbService.getDb(), fileService);
  router.use('/workspaces/:workspaceId/recordings', meetingRecordings(recordings, workspaceService));
  recordings.startWorker();
  const workspaceCollaborationService = new WorkspaceCollaborationService(
    dbService,
    workspaceService,
    workspacePublicationService,
    fileService,
  );
  const filePublicationService = new FilePublicationService(dbService, fileService, workspaceService);
  const fileStatusService = new FileStatusService(dbService, workspaceService, filePublicationService, fileService);
  const conversationService = new ConversationService(dbService, workspaceService);
  const notificationService = new NotificationService(dbService.getDb());
  configureAgentRunServices({ conversationService, fileService, notificationService });
  router.use('/notifications', notificationRoutes(notificationService));
  const knowledgeService = new KnowledgeService(dbService, workspaceService, fileService);
  const knowledgeBaseService = new KnowledgeBaseService(dbService, knowledgeService);
  const userOAuthTokenService = new UserOAuthTokenService(dbService);
  const googleOAuthService = new GoogleOAuthService(userOAuthTokenService);
  const workspaceTeamChatAgentService = new WorkspaceTeamChatAgentService(
    workspaceService,
    userService,
    workspaceCollaborationService, fileService, workspacePublicationService, dbService,
  );
  const dailyReflectionService = new DailyReflectionService(dbService);
  const userMemoryService = new UserMemoryService(dbService);
  const scheduleService = new ScheduleService(
    dbService,
    workspaceService,
    conversationService,
    userService,
    googleOAuthService,
  );
  router.use('/auth', authRoutes(userService, googleOAuthService));
  const calendarService = new CalendarService(dbService.getDb(), googleOAuthService, fetch, fileService, workspaceCollaborationService);
  const calendarProposals = new CalendarProposalService(dbService.getDb(), calendarService, workspaceService);
  const calendarFollowUps = new CalendarReviewFollowUpService(dbService.getDb(), calendarService, workspaceService, workspaceCollaborationService);
  configureAgentRunServices({ onRunCompleted: ({ userId, runId }) => calendarService.linkRunOutputs(userId, runId) });
  router.use('/v1', calendarRoutes(calendarService, calendarFollowUps));
  router.use('/v1', calendarProposalRoutes(calendarProposals));
  router.use('/v1', calendarActivityRoutes());
  calendarService.start();
  calendarFollowUps.start();
  router.use('/', governanceRoutes(skillGovernanceService));
  registerSkillBuilderRoutes(router, workspaceService, { userService, knowledgeService, knowledgeBaseService, skillGovernanceService });
  router.use('/agent', agentRoutes(
    workspaceService,
    fileService,
    googleOAuthService,
    userService,
    conversationService,
    knowledgeService,
    calendarService,
  ));
  router.use('/settings/calendar', calendarTelemetryRoutes(userService));
  router.use('/settings', requireSystemAdmin(userService), settingsRoutes(workspaceService, userService, dbService, { userService, knowledgeService, knowledgeBaseService, skillGovernanceService }));
  router.use('/settings/reflections', requireSystemAdmin(userService), settingsReflectionRoutes(dailyReflectionService));
  router.use('/users', requireSystemAdmin(userService), usersRoutes(userService));
  // Read-only workspace oversight. Every route under it is a GET; see the note
  // in `adminWorkspaces.ts` for why the mutation surface is deliberately empty.
  router.use(
    '/admin/workspaces',
    requireSystemAdmin(userService),
    adminWorkspaceRoutes(workspaceService, fileService),
  );
  router.use('/knowledge', requireSystemAdmin(userService), knowledgeRoutes(knowledgeService, { global: true }));
  router.use('/knowledge-catalog', knowledgeCatalogRoutes(knowledgeService));
  // Not admin-gated: team leads manage their own bases; access is enforced in the service.
  router.use('/knowledge-bases', knowledgeBaseRoutes(knowledgeBaseService, knowledgeService));
  router.use('/workspaces', workspaceRoutes(workspaceService, workspacePublicationService, userService));
  router.use(
    '/workspaces/:workspaceId/collaboration',
    workspaceCollaborationRoutes(workspaceCollaborationService, workspaceTeamChatAgentService),
  );
  // Agent-JWT-authenticated internal callbacks (spec F3.4). Not gated by the
  // browser userContext middleware; each route verifies the signed agent token
  // and its bound scope itself.
  router.use('/internal/agent', internalAgentRoutes(workspaceCollaborationService, calendarService, userService, workspaceService, calendarProposals));
  router.use('/workspaces/:workspaceId/files', fileRoutes(
    fileService, workspaceService, googleOAuthService, undefined, fileStatusService, filePublicationService,
  ));
  router.use('/workspaces/:workspaceId/knowledge', knowledgeRoutes(knowledgeService));
  router.use('/workspaces/:workspaceId/schedules', scheduleRoutes(scheduleService));
  router.use('/me', meMemoryRoutes(workspaceService, userMemoryService));
  router.use('/', conversationRoutes(conversationService));

  scheduleService.startScheduler();

  return router;
}
