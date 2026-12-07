import { expect, test, type Page } from '@playwright/test';

declare global {
  interface Window {
    meetingTestTrackStates: () => MediaStreamTrackState[];
  }
}

const workspace = {
  id: '126def67-9029-40cb-8720-4533518ac29b',
  name: 'Meeting workspace',
  canEdit: true,
  role: 'owner',
  visibility: 'private',
  workspaceType: 'private',
  status: 'active',
  updatedAt: '2026-12-01T00:00:00.000Z',
  createdAt: '2026-12-01T00:00:00.000Z',
};

async function startRecording(page: Page, baseURL = '') {
  test.skip(!baseURL.startsWith('http://127.0.0.1:'), 'Local Vite required');
  const origin = new URL(baseURL).origin;
  await page.setViewportSize({ width: 1480, height: 940 });
  const discardedRecordings: string[] = [];
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() === 'DELETE' && path.includes('/recordings/')) discardedRecordings.push(path);
    const headers = {
      'access-control-allow-origin': origin,
      'access-control-allow-credentials': 'true',
      'access-control-allow-headers': route.request().headers()['access-control-request-headers'] || '*',
      'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS',
    };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });

    let json: unknown = {};
    if (path.endsWith('/auth/me')) {
      json = { authenticated: true, authMode: 'hybrid', user: {
        userId: '256def67-9029-40cb-8720-4533518ac29b',
        externalId: 'meeting-test',
        displayName: 'Transcript tester',
      } };
    } else if (path.endsWith('/workspaces')) {
      json = [workspace];
    } else if (path.endsWith(`/workspaces/${workspace.id}`)) {
      json = workspace;
    } else if (/\/(files|conversations|recent|personas)$/.test(path)) {
      json = [];
    } else if (path.endsWith('/folders')) {
      json = { folders: [] };
    } else if (path.endsWith('/notifications')) {
      json = { notifications: [], unreadCount: 0 };
    } else if (path.endsWith('/schedules')) {
      json = { schedules: [] };
    } else if (path.endsWith('/slash-metadata')) {
      json = { skills: [], mcpServers: [], plugins: [] };
    }
    return route.fulfill({ headers, json });
  });

  // Use the production capture and AudioWorklet, with deterministic substitutes
  // for browser permission requests and physical audio devices.
  await page.addInitScript(() => {
    const tracks: MediaStreamTrack[] = [];
    window.meetingTestTrackStates = () => tracks.map((track) => track.readyState);

    function syntheticInput(tab: boolean) {
      const context = new AudioContext();
      const oscillator = context.createOscillator();
      oscillator.frequency.value = tab ? 400 : 800;
      const destination = context.createMediaStreamDestination();
      oscillator.connect(destination);
      oscillator.start();
      const audioTrack = destination.stream.getAudioTracks()[0];
      tracks.push(audioTrack);
      if (!tab) return destination.stream;

      const videoTrack = document.createElement('canvas').captureStream().getVideoTracks()[0];
      const getSettings = videoTrack.getSettings.bind(videoTrack);
      videoTrack.getSettings = () => ({ ...getSettings(), displaySurface: 'browser' });
      tracks.push(videoTrack);
      return new MediaStream([audioTrack, videoTrack]);
    }

    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => syntheticInput(false) });
    Object.defineProperty(navigator.mediaDevices, 'getDisplayMedia', { value: async () => syntheticInput(true) });
  });

  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const recording = page.getByRole('heading', { name: 'Recording', exact: true });
  const trackStates = () => page.evaluate(() => window.meetingTestTrackStates());
  const liveTracks = ['live', 'live', 'live'];

  await page.goto('/');
  await button('Open workspace menu').click();
  await page.getByRole('textbox', { name: 'Search workspaces', exact: true }).first().fill(workspace.name);
  await page.getByRole('button', { name: /Meeting workspace/i }).filter({ visible: true }).first().click();
  await button('Add files or folders').click();
  await page.getByRole('menuitem', { name: 'Transcribe recording' }).click();
  await expect(page.getByRole('heading', { name: 'Transcribe meeting' })).toBeVisible();
  await expect(page.getByRole('radio', { name: 'Auto-detect' })).toBeChecked();
  await page.getByRole('radio', { name: 'Bahasa Melayu' }).check();
  await expect(page.getByRole('radio', { name: 'Bahasa Melayu' })).toBeChecked();

  await button('Select meeting tab').click();
  await button('Allow microphone').click();
  await button('Start recording').click();
  await expect(recording).toBeVisible();
  await expect(page.locator('.meeting-transcript-panel__recording')).toHaveCSS('background-color', 'rgb(66, 42, 30)');
  await expect.poll(trackStates).toEqual(liveTracks);

  return { button, recording, trackStates, liveTracks, discardedRecordings };
}

test('keeps one meeting recording across Canvas navigation and releases it on discard', async ({ page, baseURL }) => {
  const { button, recording, trackStates, liveTracks } = await startRecording(page, baseURL);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(recording).toBeVisible();
  await button('chat').click();
  await expect(recording).toHaveCount(0);
  await expect.poll(trackStates).toEqual(liveTracks);
  await button('Return to meeting transcript').click();
  await expect(recording).toBeVisible();

  await page.setViewportSize({ width: 1480, height: 940 });
  await expect(recording).toBeVisible();
  await button('Go to landing page').click();
  await expect(recording).toHaveCount(0);
  await expect.poll(trackStates).toEqual(liveTracks);
  await button('Return to meeting transcript').click();
  await expect(recording).toBeVisible();

  await button('Close meeting transcription').click();
  await button('Discard').click();
  await expect(recording).toHaveCount(0);
  await expect.poll(trackStates).toEqual(['ended', 'ended', 'ended']);
});

test('keeps recording when the user cancels navigation and discards once when they leave', async ({ page, baseURL }) => {
  const { button, recording, trackStates, liveTracks, discardedRecordings } = await startRecording(page, baseURL);
  await button('Agent settings').click();
  const leaveDialog = page.getByRole('alertdialog', { name: 'Discard recording and leave?' });
  await expect(leaveDialog).toBeVisible();
  await button('Stay').click();
  await expect(leaveDialog).toHaveCount(0);
  await expect(recording).toBeVisible();
  await expect.poll(trackStates).toEqual(liveTracks);
  expect(discardedRecordings).toEqual([]);

  await button('Open workspace menu').click();
  await button('Logout').click();
  await expect(leaveDialog).toBeVisible();
  await button('Stay').click();
  await button('Agent settings').click();
  await expect(leaveDialog).toBeVisible();
  await button('Discard and leave').click();
  await expect(page).toHaveURL(/\/settings$/);
  await expect.poll(() => discardedRecordings.length).toBe(1);
  await expect(recording).toHaveCount(0);
  await expect.poll(trackStates).toEqual(['ended', 'ended', 'ended']);
});
