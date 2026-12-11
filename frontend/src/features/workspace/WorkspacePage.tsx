import NotificationCenter from '../../components/NotificationCenter';
import { AudioLines } from 'lucide-react';
import { MeetingTranscriptHost } from './meeting/MeetingTranscriptHost';
import { usePromptSuggestion } from '../../hooks/usePromptSuggestion';
import { useWorkspaceStarterPrompts } from '../../hooks/useWorkspaceStarterPrompts';
import WorkspaceNavigator from '../../components/WorkspaceNavigator';
import WorkspaceFileDropZone from '../../components/WorkspaceFileDropZone';
import { uploadWorkspaceBatch } from '../../utils/workspaceUploads';
import { lazy, Suspense, useState, useEffect, useRef, useCallback, useMemo, useSyncExternalStore, type ChangeEvent } from 'react';
import type { ComponentProps, CSSProperties } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { useNavigate, useLocation, useBlocker } from 'react-router-dom';
import {
  Box,
  CssBaseline,
  Snackbar,
  ThemeProvider,
  type PaletteMode,
} from '@mui/material';
import { Button } from '@astryxdesign/core/Button';
import { AlertDialog } from '@astryxdesign/core/AlertDialog';
import { ButtonGroup } from '@astryxdesign/core/ButtonGroup';
import { Card } from '@astryxdesign/core/Card';
import { CodeBlock } from '@astryxdesign/core/CodeBlock';
import { DropdownMenu } from '@astryxdesign/core/DropdownMenu';
import { Icon as AstryxIcon } from '@astryxdesign/core/Icon';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Item } from '@astryxdesign/core/Item';
import { ToggleButton } from '@astryxdesign/core/ToggleButton';
import { CalendarDays, BookOpen, Check, CheckSquare, Copy, Edit, Trash, Plus, Minus, X, ChevronLeft, ChevronDown, RotateCcw, Printer, Download, Link as LinkIcon, Loader2, FolderPlus, FolderUp, Upload, Paperclip, Home, ArrowUp, Search, File as FileIcon, MessageSquare, Wrench, Plug, Sparkles, GitCompareArrows, History } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import { safeMarkdownUrlTransform } from '../../utils/markdownUrls';
import { remarkEditorHtml } from '../../utils/remarkEditorHtml';
import remarkGfm from 'remark-gfm';
import {
  createWorkspace,
  createPrivateWorkspaceCopy,
  getWorkspaces,
  renameWorkspace,
  getPublishedVersionFileContent,
  getPublishedVersionSnapshot,
  syncWorkspaceWithTeam,
  autoSyncWorkspaceWithTeam,
  unshareWorkspace,
  reshareWorkspace,
  trashWorkspace,
  restoreWorkspace,
  leaveWorkspace,
  reconnectWorkspace,
  WorkspaceApiError,
  type PublicationConflict,
  type PublishedWorkspaceVersion,
} from '../../services/workspaceApi';
import {
  createWorkspaceSchedule,
  deleteWorkspaceSchedule,
  fetchWorkspaceSchedules,
  runWorkspaceScheduleNow,
  updateWorkspaceSchedule,
} from '../../services/scheduleApi';
import {
  getFiles,
  createFile,
  createFolder,
  createTextFile,
  getFolders,
  importGoogleDriveFiles,
  updateFileContent,
  deleteFolder,
  deleteFile,
  getFileContent,
  moveFolder,
  renameFolder,
  renameFile,
} from '../../services/fileApi';
import {
  subscribeThreadAssociation,
  getThreadAssociationSnapshot,
} from '../../services/teamThreadAssociation';
import {
  subscribePrivateWorkOrigin,
  getPrivateWorkOriginSnapshot,
  clearPrivateWorkOrigin,
} from '../../services/privateWorkOrigin';
import { getReleaseBReadiness, isReleaseBReady } from '../../services/teamThreadWorkApi';
import {
  cancelRun,
  fetchSlashMetadata,
  getRunStatus,
  isInternalStreamContent,
  startAgentRun,
  streamAgentRun,
  submitRunAction,
  submitRunDecision,
  submitRunResponse,
  type AgentRunStatus,
  type AgentStreamChunk,
} from '../../services/agentApi';
import { setAttachmentMaxBytes } from '../../utils/attachmentLimits';
import { vitePublicEnv } from '../../config/env';
import {
  fetchRecentConversations,
  createConversation as createConversationApi,
  fetchConversationDetail,
  appendMessage as appendConversationMessage,
  deleteConversation as deleteConversationApi,
  truncateConversationMessages,
} from '../../services/conversationApi';
import { listAccessibleKnowledge } from '../../services/knowledgeApi';
import { fetchKnowledgeBaseCatalog, type KnowledgeBaseSummary } from '../../services/knowledgeBaseApi';
import {
  DEFAULT_PERSONA_NAME,
  DEFAULT_PERSONAS,
  LANDING_PERSONA_ORDER,
  deploymentPersonas,
  normalizePersonaName,
} from './utils/personas';
import type {
  Workspace,
  File as WorkspaceFile,
  ConversationSummary,
  ConversationMessage,
  ToolEvent,
  ToolOutputFile,
  DashboardArtifactInfo,
  ConversationMessageMetadata,
  InterruptAction,
  InterruptAnswersByQuestionId,
  InterruptQuestion,
  GoogleDrivePickerItem,
  PluginDefinition,
  SkillDefinition,
  WorkspaceSchedule,
  WorkspaceScheduleDraft,
  TaggedFileRef,
  FileStatus,
} from '../../types';
import CollapsibleDrawer from '../../components/CollapsibleDrawer';
import WorkspaceShareDialog from '../../components/WorkspaceShareDialog';
import WorkspacePublishDialog from '../../components/WorkspacePublishDialog';
import WorkspaceHistoryDialog from '../../components/WorkspaceHistoryDialog';
import WorkspaceConflictDialog from '../../components/WorkspaceConflictDialog';
import WorkspaceWithdrawPublicationDialog from '../../components/WorkspaceWithdrawPublicationDialog';
import CanvasAnnotations from '../../components/CanvasAnnotations';
import { OfficeDocumentContext } from '../../components/OfficeDocumentContext';
import WorkspaceCollaborationDialog from '../../components/WorkspaceCollaborationDialog';
import WorkspaceReviewChangesDialog from '../../components/WorkspaceReviewChangesDialog';
import {
  DRAFT_SYNC_ACTION_LABEL,
  extractSyncConflicts,
  isDraftSyncActionable,
  isLinkedDraftWorkspace,
} from '../../utils/workspaceDraftSync';
import {
  isLinkedDraftAutoSyncEligible,
  getWorkspaceLifecycleStatus,
  WORKSPACE_LIFECYCLE_ACTION_LABELS,
  type WorkspaceLifecycleAction,
} from '../../utils/workspaceLifecycle';
import {
  canMutateWorkspaceContent,
  isPublishedVersionFileId,
  isPublishedVersionMode,
  publishedVersionLabel,
  type PublishedVersionSelection,
} from '../../utils/workspacePublicationMode';
import { resolveWorkspaceCanvasTitle } from '../../utils/workspaceCanvas';
import {
  markInteractionResponseReceived,
  shouldRefreshWorkspaceFilesForRunStatus,
} from '../../utils/agentProgress';
import ScheduleDialog from '../../components/schedules/ScheduleDialog';
import WorkspaceSchedulesPanel from '../../components/schedules/WorkspaceSchedulesPanel';
import CalendarWorkspace from '../calendar/CalendarWorkspace';
import type { UIBlock } from '../../components/UIBlockRenderer';
import ExpandableSidebar from '../../components/ExpandableSidebar';
import PaneResizeHandle from '../../components/PaneResizeHandle';
import { useHorizontalPaneResize } from '../../hooks/useHorizontalPaneResize';
import WorkspaceFileTree from '../../components/WorkspaceFileTree';
import FileProvenanceDialog from '../../components/FileProvenanceDialog';
import FileStatusChip from '../../components/FileStatusChip';
import GoogleDriveDeliveryButton from '../../components/GoogleDriveDeliveryButton';
import FileStatusFilterBar, { type FileStatusFilter } from '../../components/FileStatusFilterBar';
import DashboardCanvas from '../dashboard/components/DashboardCanvas';
import AgentChatPane from '../../components/chat/AgentChatPane';
import ChatInputArea, { type ChatMentionSuggestion } from '../../components/chat/ChatInputArea';
import ChatMessageList from '../../components/chat/ChatMessageList';
import LumoPet from '../../components/lumo/LumoPet';
import lumoSpriteSheet from '../../assets/lumo/lumo-spritesheet.webp';
import type { InteractionRequest, InteractionResponse } from '@helpudoc/contracts/types';
import { buildApprovalDraftContent, buildApprovalReview } from '../chat/interrupts/approvalReview';
import type { RenderableInterruptAction } from '../chat/interrupts/actions';
import DrivePickerModal from '../../components/chat/DrivePickerModal';
import GoogleDriveIcon from '../../components/chat/GoogleDriveIcon';
import type { ChatComposerAttachment } from '../chat/types';
import {
  getDashboardManifestPath,
  normalizeWorkspaceRelativePath,
  resolveDashboardPackagePath,
} from './utils/workspacePaths';
import { useAuth } from '../../auth/useAuth';
import {
  extractToolPathFiles,
  getFriendlyToolName,
  isBenignToolNoise,
  isBenignToolStreamContent,
  translateToolChunkForStorage,
} from '../../utils/toolActivitySummary';
import {
  CANVAS_ZOOM_STEP,
  MAX_CANVAS_ZOOM,
  MIN_CANVAS_ZOOM,
  SLASH_COMMANDS,
} from '../../constants/workspace';
import { isSystemFile, normalizeFilePath } from '../../utils/files';
import { isBinaryOfficeDocument } from '../../utils/officeFiles';
import type { NativeDocxEditorHandle, NativeDocxEditorState } from '../../components/NativeDocxEditor';
import {
  areStructuredClarificationQuestionsComplete,
  buildClarificationDraftStorageKey,
  buildStructuredClarificationMessage,
  hasStructuredClarificationAnswers,
} from '../../utils/clarifications';
import {
  buildWorkspaceDestinationPath,
  getWorkspaceParentFolderPath,
  normalizeWorkspaceFolderPath,
} from '../../utils/workspaceFileTree';
import {
  mapMessagesToAgentHistory,
  mergeMessageMetadata,
  mergeMonotonicAssistantText,
  sanitizeRunPolicy,
} from '../../utils/messages';
import { getImplicitContinuationContext, buildContinuationPrompt } from '../../utils/implicitSkillContinuation';
import { createMarkdownComponents } from '../../components/markdown/MarkdownShared';
import { applyColorModeToDocument, buildAppTheme, resolveInitialColorMode } from '../../theme';
import '../../cozy-owl.css';

import { assertUnchangedDeck, buildStylePreviewPrompt, isHtmlSlideDeck, stylePreviewPath, withActiveSlideContext, type SlideStyle, type BrowseSlideStylesRequest } from '../../components/slides/slideStyleWorkflow';
import type { DeckRevision, StyleDraft } from '../../components/slides/SlideStyleBrowser';
const SlideStyleBrowser = lazy(() => import('../../components/slides/SlideStyleBrowser'));
const FileEditor = lazy(() => import('../../components/FileEditor'));
const MeetingRecordingView = lazy(() => import('./meeting/MeetingRecordingView').then(m => ({ default: m.MeetingRecordingView })));
const MeetingTranscriptPanel = lazy(() => import('./meeting/MeetingTranscriptPanel').then(m => ({ default: m.MeetingTranscriptPanel })));
const UIBlockRenderer = lazy(() => import('../../components/UIBlockRenderer'));

const drawerWidth = 280;
const FILE_PANE_WIDTH_STORAGE_KEY = 'helpudoc.workspace.filePaneWidth';
const AGENT_PANE_WIDTH_STORAGE_KEY = 'helpudoc.workspace.agentPaneWidth';
const DEFAULT_FILE_PANE_WIDTH = 320;
const DEFAULT_AGENT_PANE_WIDTH = 352;
const COLLAPSED_FILE_PANE_WIDTH = 52;
const COLLAPSED_AGENT_PANE_WIDTH = 48;
const MIN_FILE_PANE_WIDTH = 200;
const MAX_FILE_PANE_WIDTH = 520;
const MIN_AGENT_PANE_WIDTH = 280;
const MAX_AGENT_PANE_WIDTH = 720;
const MOBILE_WORKSPACE_QUERY = '(max-width: 767px)';
const LUMO_SPRITE_COLUMNS = 8;
const LUMO_SPRITE_ROWS = 9;
const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

type MobileWorkspaceSurface = 'chat' | 'canvas';

type RerunMessageOptions = {
  replacementText?: string;
  skipConfirm?: boolean;
};

type PendingRerunConfirmation = {
  messageId: ConversationMessage['id'];
  options?: RerunMessageOptions;
};

const summarizeComposerAttachments = (attachments: ChatComposerAttachment[]): string => {
  if (!attachments.length) {
    return '';
  }
  return attachments
    .map((attachment) => (attachment.source === 'drive' ? `${attachment.name} (Drive)` : attachment.name))
    .join(', ');
};

const createLocalComposerAttachment = (file: File): Extract<ChatComposerAttachment, { source: 'local' }> => ({
  id: `local:${file.name}:${file.size}:${file.lastModified}:${Math.random().toString(16).slice(2)}`,
  name: file.name || `Pasted image ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`,
  source: 'local',
  file,
  previewUrl: file.type.startsWith('image/') ? URL.createObjectURL(file) : undefined,
});

const createDriveComposerAttachment = (
  item: GoogleDrivePickerItem,
): Extract<ChatComposerAttachment, { source: 'drive' }> => ({
  id: `drive:${item.id}:${Math.random().toString(16).slice(2)}`,
  name: item.name,
  source: 'drive',
  driveItem: item,
});

const revokeLocalAttachmentPreview = (attachment: ChatComposerAttachment) => {
  if (attachment.source === 'local' && attachment.previewUrl) {
    URL.revokeObjectURL(attachment.previewUrl);
  }
};

const addFolderPath = (paths: string[], folderPath: string) => {
  const normalized = normalizeWorkspaceFolderPath(folderPath);
  if (!normalized) {
    return paths;
  }
  const next = new Set(paths);
  const parts = normalized.split('/');
  for (let index = 1; index <= parts.length; index += 1) {
    next.add(parts.slice(0, index).join('/'));
  }
  return Array.from(next).sort((left, right) => left.localeCompare(right, undefined, { numeric: true, sensitivity: 'base' }));
};

const replaceFolderPathPrefix = (value: string, sourceFolder: string, destinationFolder: string) => {
  if (value === sourceFolder) {
    return destinationFolder;
  }
  const sourcePrefix = `${sourceFolder}/`;
  if (value.startsWith(sourcePrefix)) {
    return `${destinationFolder}/${value.slice(sourcePrefix.length)}`;
  }
  return value;
};

const getUploadRelativePath = (file: File) => {
  const relativePath = file.webkitRelativePath || file.name;
  return normalizeFilePath(relativePath).replace(/^\/+/, '');
};

type WorkspaceFileDialogState =
  | { kind: 'create-folder'; value: string; busy: boolean; error?: string }
  | { kind: 'rename-folder'; folder: { path: string; name: string; fileCount: number }; value: string; busy: boolean; error?: string }
  | { kind: 'rename-file'; file: WorkspaceFile; value: string; busy: boolean; error?: string }
  | { kind: 'delete-file'; file: WorkspaceFile; busy: boolean; error?: string }
  | { kind: 'delete-folder'; folder: { path: string; fileCount: number }; busy: boolean; error?: string }
  | { kind: 'bulk-delete'; fileIds: string[]; fileCount: number; busy: boolean; error?: string };

const STREAM_DEBUG_ENABLED = vitePublicEnv.debugStream;

const editorLoadingFallback = (
  <div className="flex h-full items-center justify-center text-sm text-slate-500">
    Loading editor…
  </div>
);

const canvasLoadingFallback = (
  <div className="flex h-full items-center justify-center text-sm text-slate-500">
    Loading preview…
  </div>
);

function MobileLumoAvatar({
  busy = false,
  notify = false,
  size = 40,
}: {
  busy?: boolean;
  notify?: boolean;
  size?: number;
}) {
  const row = busy ? 6 : notify ? 7 : 0;
  const column = busy || notify ? 1 : 0;
  const xPct = (column / (LUMO_SPRITE_COLUMNS - 1)) * 100;
  const yPct = (row / (LUMO_SPRITE_ROWS - 1)) * 100;

  return (
    <span
      className="inline-flex shrink-0 items-center justify-center rounded-full border border-sky-100 bg-sky-50 shadow-sm"
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <span
        className="block bg-no-repeat"
        style={{
          width: size * 0.78,
          height: size * 0.78 * (208 / 192),
          backgroundImage: `url(${lumoSpriteSheet})`,
          backgroundPosition: `${xPct}% ${yPct}%`,
          backgroundSize: `${LUMO_SPRITE_COLUMNS * 100}% ${LUMO_SPRITE_ROWS * 100}%`,
        }}
      />
    </span>
  );
}

type CommandSuggestion = {
  id: string;
  command: string;
  description: string;
  insertCommand?: string;
  category?: string;
};

type RankedCommandSuggestion = {
  suggestion: CommandSuggestion;
  searchTerms: string[];
  boost?: number;
};

const normalizeSlashSearchText = (value: string) => value
  .toLowerCase()
  .replace(/^\/+/, '')
  .replace(/[_/.-]+/g, ' ')
  .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
  .replace(/\s+/g, ' ')
  .trim();

const slashSearchEditDistance = (left: string, right: string): number => {
  if (left === right) return 0;
  if (!left.length) return right.length;
  if (!right.length) return left.length;
  const previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let leftIndex = 1; leftIndex <= left.length; leftIndex += 1) {
    const current = [leftIndex];
    for (let rightIndex = 1; rightIndex <= right.length; rightIndex += 1) {
      current[rightIndex] = Math.min(
        current[rightIndex - 1] + 1,
        previous[rightIndex] + 1,
        previous[rightIndex - 1] + (left[leftIndex - 1] === right[rightIndex - 1] ? 0 : 1),
      );
    }
    previous.splice(0, previous.length, ...current);
  }
  return previous[right.length];
};

const scoreSlashSearchCandidate = (query: string, terms: string[]): number | null => {
  const normalizedQuery = normalizeSlashSearchText(query);
  if (!normalizedQuery) return 0;
  const queryTokens = normalizedQuery.split(' ').filter(Boolean);
  const normalizedTerms = terms.map(normalizeSlashSearchText).filter(Boolean);
  const words = normalizedTerms.flatMap((term) => term.split(' ').filter(Boolean));
  let score = 0;

  for (const queryToken of queryTokens) {
    let tokenScore = 0;
    for (const word of words) {
      if (word === queryToken) {
        tokenScore = Math.max(tokenScore, 160);
      } else if (word.startsWith(queryToken)) {
        tokenScore = Math.max(tokenScore, 130 - Math.min(30, word.length - queryToken.length));
      } else if (queryToken.length >= 2 && word.includes(queryToken)) {
        tokenScore = Math.max(tokenScore, 85);
      } else if (queryToken.length >= 3) {
        const distance = slashSearchEditDistance(queryToken, word);
        const allowedDistance = Math.max(1, Math.floor(queryToken.length * 0.3));
        if (distance <= allowedDistance) {
          tokenScore = Math.max(tokenScore, 65 - distance * 10);
        }
      }
    }
    if (!tokenScore) return null;
    score += tokenScore;
  }

  for (const term of normalizedTerms) {
    if (term === normalizedQuery) score += 500;
    else if (term.startsWith(normalizedQuery)) score += 300;
    else if (normalizedQuery.length >= 2 && term.includes(normalizedQuery)) score += 180;
  }
  return score;
};

const rankSlashSearchCandidates = (
  query: string,
  candidates: RankedCommandSuggestion[],
  limit = 16,
): CommandSuggestion[] => candidates
  .map((candidate, index) => ({
    ...candidate,
    index,
    score: scoreSlashSearchCandidate(query, candidate.searchTerms),
  }))
  .filter((candidate): candidate is typeof candidate & { score: number } => candidate.score !== null)
  .sort((left, right) => (right.score + (right.boost || 0)) - (left.score + (left.boost || 0)) || left.index - right.index)
  .slice(0, limit)
  .map(({ suggestion }) => suggestion);

const getCommandCategory = (command: CommandSuggestion) => {
  if (command.category) {
    return command.category;
  }
  if (command.command.startsWith('/skill')) {
    return 'Skills';
  }
  if (command.command.startsWith('/mcp')) {
    return 'Data Sources';
  }
  return 'Automation';
};

type ParsedSlashDirective =
  | { kind: 'skill'; skillId: string; prompt: string; raw: string }
  | { kind: 'mcp'; serverId: string; prompt: string; raw: string }
  | { kind: 'pet'; action: 'on' | 'off'; prompt: string; raw: string }
  | { kind: 'none'; prompt: string; raw: string };

type WorkspaceKnowledgeSource = {
  id: number;
  title: string;
  metadata?: {
    ingestion?: {
      status?: string;
      bundlePath?: string | null;
    };
  } | null;
};

type ActiveRunInfo = {
  runId: string;
  conversationId: string;
  workspaceId: string;
  persona: string;
  turnId: string;
  placeholderId: ConversationMessage['id'];
  lastStreamId?: string;
  streamReconnectAttempts?: number;
  status: AgentRunStatus;
};

type ConversationAttentionState = {
  status: Exclude<AgentRunStatus, 'queued'>;
  label?: string;
  updatedAt: string;
};

type ScheduleDialogState = {
  draft: WorkspaceScheduleDraft;
  schedule?: WorkspaceSchedule | null;
};

const ACTIVE_RUNS_STORAGE_KEY = 'helpudoc-active-runs';
const LUMO_VISIBILITY_STORAGE_KEY = 'helpudoc-lumo-visible';
const MARKDOWN_FILE_EXTENSIONS = ['.md'];
const HTML_FILE_EXTENSIONS = ['.html', '.htm'];
const IMAGE_FILE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.gif', '.bmp', '.webp'];

const generateTurnId = () => {
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.randomUUID) {
    return globalThis.crypto.randomUUID();
  }
  return `turn-${Date.now()}-${Math.random().toString(16).slice(2)}`;
};

const DEFAULT_PLAN_FILE_PATH = 'research_plan.md';

const loadLumoVisibility = (): boolean => {
  if (typeof window === 'undefined') {
    return true;
  }
  try {
    return window.localStorage.getItem(LUMO_VISIBILITY_STORAGE_KEY) !== 'off';
  } catch {
    return true;
  }
};

const normalizeRunStatus = (
  status?: ConversationMessageMetadata['status'] | AgentRunStatus,
): Exclude<AgentRunStatus, 'queued'> => {
  if (!status || status === 'queued') {
    return 'running';
  }
  return status;
};

const isTerminalRunStatus = (
  status?: ConversationMessageMetadata['status'] | AgentRunStatus,
): status is 'completed' | 'failed' | 'cancelled' => (
  status === 'completed' || status === 'failed' || status === 'cancelled'
);

const CLARIFICATION_INTERACTION_PRESENTATIONS = new Set([
  'questionnaire',
  'style_preview',
]);

const isClarificationInteractionRequest = (request?: InteractionRequest | null): boolean => {
  const presentation = typeof request?.presentation === 'string' ? request.presentation.trim() : '';
  return CLARIFICATION_INTERACTION_PRESENTATIONS.has(presentation);
};

const trimMilestone = (value?: string): string => {
  const normalized = String(value || '').replace(/\s+/g, ' ').trim();
  if (!normalized) {
    return '';
  }
  return normalized.length > 120 ? `${normalized.slice(0, 117)}...` : normalized;
};

const isSummaryLikeAgentText = (value?: string): boolean => {
  const text = String(value || '').trim();
  if (!text) {
    return false;
  }
  return (
    /^Updated file\s+\//i.test(text) ||
    /^Completed successfully\.?$/i.test(text) ||
    /^The run (failed|was stopped)/i.test(text) ||
    /^Artifact contract failed\.?$/i.test(text) ||
    /^Missing:/i.test(text) ||
    /^PLAN_(APPROVAL|EDIT|REJECTION|REJECT|CLARIFICATION|ACTION)_[A-Z_]+/i.test(text) ||
    /^Command\s*\(/i.test(text)
  );
};

const isTransientToolActivitySummary = (value?: string): boolean => {
  const normalized = String(value || '')
    .trim()
    .replace(/\u2026/g, '...')
    .replace(/\s+/g, ' ')
    .toLowerCase();
  if (!normalized) {
    return true;
  }
  return (
    /^(reading|checking|searching|listing|loading|preparing|running|working|updating|editing|creating|drafting)\b.*\.{0,3}$/i.test(normalized) ||
    /^working through (your|the current) request\.?$/i.test(normalized) ||
    /^working on your request\.?$/i.test(normalized)
  );
};

const summarizeMessageFromToolEvents = (
  message?: ConversationMessage | null,
  status?: AgentRunStatus,
): string => {
  const toolEvents = message?.toolEvents || [];
  const latestFinishedEvent = [...toolEvents]
    .reverse()
    .find((event) => {
      if (!(event.status === 'completed' || event.status === 'error')) {
        return false;
      }
      const summary = String(event.summary || '').trim();
      if (!summary || isSummaryLikeAgentText(summary)) {
        return false;
      }
      if (isTransientToolActivitySummary(summary)) {
        return false;
      }
      if (isBenignToolNoise(event)) {
        return false;
      }
      return true;
    });
  if (latestFinishedEvent?.summary?.trim()) {
    return latestFinishedEvent.summary.trim();
  }
  const latestOutputFile = [...toolEvents]
    .reverse()
    .flatMap((event) => event.outputFiles || [])
    .find((file) => typeof file.path === 'string' && file.path.trim());
  if (latestOutputFile?.path) {
    return `Updated file ${latestOutputFile.path}`;
  }
  if (status === 'completed') {
    return 'Completed successfully.';
  }
  if (status === 'failed') {
    return 'The run failed before it could finish.';
  }
  if (status === 'cancelled') {
    return 'The run was stopped before completion.';
  }
  return '';
};

const settleRunningToolEventsForStatus = (
  events: ToolEvent[] | undefined,
  status?: AgentRunStatus,
): ToolEvent[] | undefined => {
  if (!events?.length || !isTerminalRunStatus(status)) {
    return events;
  }
  const finishedAt = new Date().toISOString();
  let changed = false;
  const next = events.map((event) => {
    if (event.status !== 'running') {
      return event;
    }
    changed = true;
    return {
      ...event,
      status: status === 'completed' ? 'completed' as const : 'error' as const,
      finishedAt: event.finishedAt || finishedAt,
    };
  });
  return changed ? next : events;
};

const formatWorkspaceLastUsed = (updatedAt?: string) => {
  if (!updatedAt) {
    return 'Recently';
  }
  const timestamp = new Date(updatedAt).getTime();
  if (Number.isNaN(timestamp)) {
    return 'Recently';
  }
  const diffMs = Date.now() - timestamp;
  if (diffMs < 60_000) {
    return 'Just now';
  }
  if (diffMs < 86_400_000) {
    return 'Today';
  }
  if (diffMs < 172_800_000) {
    return 'Yesterday';
  }
  return new Date(updatedAt).toLocaleDateString();
};

const hydrateWorkspace = (workspace: Omit<Workspace, 'lastUsed'> & { lastUsed?: string }): Workspace => ({
  ...workspace,
  lastUsed: workspace.lastUsed ?? formatWorkspaceLastUsed(workspace.updatedAt),
});

const isDraftWorkspaceFile = (file?: WorkspaceFile | null): boolean =>
  Boolean(file && typeof file.id === 'string' && String(file.id).startsWith('draft:'));

const toStringArray = (value: unknown): string[] | undefined => {
  if (Array.isArray(value)) {
    const items = value.map((item) => String(item).trim()).filter(Boolean);
    return items.length ? items : undefined;
  }
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    const item = String(value).trim();
    return item ? [item] : undefined;
  }
  return undefined;
};

const toInterruptAnswers = (value: unknown): InterruptAnswersByQuestionId | undefined => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return undefined;
  }
  const answers: InterruptAnswersByQuestionId = {};
  Object.entries(value as Record<string, unknown>).forEach(([key, rawAnswer]) => {
    if (!key) return;
    if (Array.isArray(rawAnswer)) {
      const items = rawAnswer.map((item) => String(item).trim()).filter(Boolean);
      if (items.length) answers[key] = items;
    } else if (rawAnswer !== undefined && rawAnswer !== null) {
      const item = String(rawAnswer).trim();
      if (item) answers[key] = item;
    }
  });
  return Object.keys(answers).length ? answers : undefined;
};

const buildClarificationPayloadFromInteractionResponse = (response: InteractionResponse) => {
  const values = response.values || {};
  const selectedChoiceIds =
    toStringArray(values.selectedChoiceIds)
    || toStringArray(values.selectedChoiceId)
    || toStringArray(values.choiceIds)
    || toStringArray(values.choiceId)
    || toStringArray(values.choice);
  const selectedValues =
    toStringArray(values.selectedValues)
    || toStringArray(values.values)
    || toStringArray(values.value);
  const reservedValueKeys = new Set([
    'answersByQuestionId',
    'answers',
    'selectedChoiceIds',
    'selectedChoiceId',
    'choiceIds',
    'choiceId',
    'choice',
    'selectedValues',
    'values',
    'value',
    'notes',
    'message',
    'response',
  ]);
  const directAnswers = Object.fromEntries(
    Object.entries(values).filter(([key]) => !reservedValueKeys.has(key)),
  );
  const answersByQuestionId = toInterruptAnswers(
    values.answersByQuestionId
      || values.answers
      || directAnswers,
  );
  const message =
    response.message
    || (typeof values.notes === 'string' ? values.notes : undefined)
    || (typeof values.message === 'string' ? values.message : undefined)
    || (typeof values.response === 'string' ? values.response : undefined)
    || '';

  return {
    message,
    selectedChoiceIds,
    selectedValues,
    answersByQuestionId,
  };
};

const mergePersistedAgentMessage = (
  persisted: ConversationMessage,
  existing?: ConversationMessage | null,
): ConversationMessage => {
  const hydrated = mergeMessageMetadata(persisted);
  const persistedMetadata = (hydrated.metadata as ConversationMessageMetadata | null | undefined) || {};
  const existingMetadata = (existing?.metadata as ConversationMessageMetadata | null | undefined) || {};
  const persistedStatus = persistedMetadata.status;
  const existingStatus = existingMetadata.status;
  const effectiveStatus = persistedStatus ?? existingStatus;

  const mergedMetadata: ConversationMessageMetadata = {
    ...existingMetadata,
    ...persistedMetadata,
    status: effectiveStatus,
    runPolicy: persistedMetadata.runPolicy ?? existingMetadata.runPolicy,
    pendingInterrupt:
      persistedMetadata.pendingInterrupt !== undefined
        ? persistedMetadata.pendingInterrupt
        : persistedStatus === undefined && effectiveStatus === 'awaiting_approval'
          ? existingMetadata.pendingInterrupt
          : undefined,
  };

  const persistedText = typeof hydrated.text === 'string' ? hydrated.text : '';
  const existingText = typeof existing?.text === 'string' ? existing.text : '';
  const persistedBodySource =
    persistedMetadata.bodySource
    || (persistedText.trim().length ? (isSummaryLikeAgentText(persistedText) ? 'summary' : 'assistant') : undefined);
  const existingBodySource =
    existingMetadata.bodySource
    || (existingText.trim().length ? (isSummaryLikeAgentText(existingText) ? 'summary' : 'assistant') : undefined);

  let mergedText = persistedText;
  let mergedBodySource = persistedBodySource;
  if (!persistedText.trim().length && existingText.trim().length) {
    mergedText = existingText;
    mergedBodySource = existingBodySource;
  } else if (
    persistedBodySource === 'assistant'
    && existingBodySource === 'assistant'
    && existingText.trim().length
    && persistedText.trim().length
  ) {
    // Stream projection is monotonic. A delayed canonical snapshot must never
    // replace a longer in-memory prefix with an older prefix or suffix.
    mergedText = mergeMonotonicAssistantText(existingText, persistedText);
    mergedBodySource = mergedText === existingText ? existingBodySource : persistedBodySource;
  } else if (persistedBodySource !== 'assistant' && existingBodySource === 'assistant' && existingText.trim().length) {
    mergedText = existingText;
    mergedBodySource = existingBodySource;
  }

  if (mergedBodySource) {
    mergedMetadata.bodySource = mergedBodySource;
  } else {
    delete mergedMetadata.bodySource;
  }

  return {
    ...hydrated,
    text: mergedText,
    thinkingText: hydrated.thinkingText ?? existing?.thinkingText,
    toolEvents: settleRunningToolEventsForStatus(hydrated.toolEvents ?? existing?.toolEvents, effectiveStatus),
    metadata: Object.keys(mergedMetadata).length ? mergedMetadata : undefined,
  };
};

const loadActiveRunsFromStorage = (): Record<string, ActiveRunInfo> => {
  if (typeof window === 'undefined') {
    return {};
  }
  try {
    const raw = window.localStorage.getItem(ACTIVE_RUNS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      return parsed as Record<string, ActiveRunInfo>;
    }
  } catch (error) {
    console.error('Failed to load active runs from storage', error);
  }
  return {};
};

const isUsableWorkspaceId = (value: string | null | undefined): value is string => {
  const normalized = typeof value === 'string' ? value.trim() : '';
  return Boolean(normalized && normalized !== 'undefined' && normalized !== 'null');
};

const STARTER_PROMPTS = [
  {
    label: 'Summarize a document', icon: BookOpen,
    prompt: 'Help me summarize a document. Ask me to attach it, then highlight the key points, decisions, and follow-up actions with references to the relevant sections.',
  },
  {
    label: 'Draft a proposal', icon: Edit,
    prompt: 'Help me draft a proposal. Ask me about the client, objectives, scope, and intended audience, then propose an outline for review.',
  },
  {
    label: 'Analyze data', icon: Sparkles,
    prompt: 'Help me analyze a dataset. Ask me to attach the data and describe the questions I want to answer, then suggest an analysis plan for review.',
  },
  {
    label: 'Create a presentation', icon: FileIcon,
    prompt: 'Help me create a presentation. Ask me about the topic, audience, goals, and slide count, then propose an outline for review.',
  },
] as const;

export default function WorkspacePage() {
  const navigate = useNavigate();
  const notificationLocation = useLocation();
  const handledNotification = useRef<string | null>(null);
  const { signOut, user: authUser } = useAuth();
  const [colorMode, setColorMode] = useState<PaletteMode>(resolveInitialColorMode);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [selectedWorkspace, setSelectedWorkspace] = useState<Workspace | null>(null);
  const [workspaceSchedules, setWorkspaceSchedules] = useState<WorkspaceSchedule[]>([]);
  const [schedulesLoading, setSchedulesLoading] = useState(false);
  const [schedulesError, setSchedulesError] = useState('');
  const [isSchedulesPanelOpen, setIsSchedulesPanelOpen] = useState(false);
  const [isCalendarDrawerOpen, setIsCalendarDrawerOpen] = useState(() => new URLSearchParams(window.location.search).get('calendar') === 'open');
  const [isCalendarCanvas, setIsCalendarCanvas] = useState(false);
  const calendarAgentRef = useRef<string | undefined>(undefined);
  const calendarAgentSourceRef = useRef<string | undefined>(undefined);
  const [annotationToolbarTarget, setAnnotationToolbarTarget] = useState<HTMLDivElement | null>(null);
  const [calendarCanvasTarget, setCalendarCanvasTarget] = useState<HTMLDivElement | null>(null);
  const [scheduleDialogState, setScheduleDialogState] = useState<ScheduleDialogState | null>(null);
  const [scheduleSaving, setScheduleSaving] = useState(false);
  const [busyScheduleId, setBusyScheduleId] = useState<string | null>(null);
  const [isLandingPageVisible, setIsLandingPageVisible] = useState(true);
  const selectedWorkspaceIdRef = useRef<string | null>(null);
  const explicitWorkspaceOpenSequenceRef = useRef(0);
  const autoSyncInFlightRef = useRef<Set<string>>(new Set());
  const [workspaceSearchQuery, setWorkspaceSearchQuery] = useState('');
  const [trashedWorkspace, setTrashedWorkspace] = useState<Workspace | null>(null);
  const [isWorkspaceRenameActive, setIsWorkspaceRenameActive] = useState(false);
  const [workspaceNameDraft, setWorkspaceNameDraft] = useState('');
  const [workspaceRenameBusy, setWorkspaceRenameBusy] = useState(false);
  const [files, setFiles] = useState<WorkspaceFile[]>([]);
  // Editorial status is read off the file rows themselves, so it refreshes
  // whenever the listing does.
  const [provenanceFileId, setProvenanceFileId] = useState<string | number | null>(null);
  const [fileStatusFilter, setFileStatusFilter] = useState<FileStatusFilter>('all');
  const [workspaceKnowledge, setWorkspaceKnowledge] = useState<WorkspaceKnowledgeSource[]>([]);
  const [knowledgeBaseCatalog, setKnowledgeBaseCatalog] = useState<KnowledgeBaseSummary[]>([]);
  const [folderPaths, setFolderPaths] = useState<string[]>([]);
  const [selectedFile, setSelectedFile] = useState<WorkspaceFile | null>(null);
  const [selectedFileDetails, setSelectedFileDetails] = useState<WorkspaceFile | null>(null);
  // Release B (F6/F8): the current explicit future-edit thread association for
  // this workspace, so a new workspace-audience annotation links to it (F8) and
  // the editor can show/clear it. Referentially stable snapshot avoids loops.
  const activeThreadAssociation = useSyncExternalStore(
    subscribeThreadAssociation,
    () => (selectedWorkspace ? getThreadAssociationSnapshot(selectedWorkspace.id) : null),
  );
  // Release B readiness gate for host surfaces (annotations sharing + linking,
  // collaboration dialog submit/review). Fail-safe false; fetched per workspace.
  const [releaseBReady, setReleaseBReady] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setReleaseBReady(false);
    if (!selectedWorkspace) return;
    const wid = selectedWorkspace.id;
    void getReleaseBReadiness(wid)
      .then((r) => { if (!cancelled) setReleaseBReady(isReleaseBReady(r)); })
      .catch(() => { if (!cancelled) setReleaseBReady(false); });
    return () => { cancelled = true; };
  }, [selectedWorkspace]);

  // Release B (F7): private-work origin for the CURRENT workspace, if it is a
  // private working copy the user entered from a Shared thread. Drives the
  // "Return to thread" banner. Stable snapshot avoids loops.
  const privateWorkOrigin = useSyncExternalStore(
    subscribePrivateWorkOrigin,
    () => (selectedWorkspace ? getPrivateWorkOriginSnapshot(selectedWorkspace.id) : null),
  );
  const [bannerReturnError, setBannerReturnError] = useState('');

  // Release B (F7): keep the collaboration dialog's workspace object FRESH from
  // the loaded workspaces list by id. Without this, after refreshWorkspaceList
  // the dialog would keep a stale contentRevision and a moved-Shared-revision
  // conflict could never recover (round45). Only updates identity when the
  // revision/content actually changed, avoiding needless renders.
  useEffect(() => {
    setCollaborationWorkspace((current) => {
      if (!current) return current;
      const fresh = workspaces.find((w) => w.id === current.id);
      if (fresh && fresh.contentRevision !== current.contentRevision) return fresh;
      return current;
    });
  }, [workspaces]);
  const [openSlideStylesToken, setOpenSlideStylesToken] = useState(0);
  const [slideStyleChoice, setSlideStyleChoice] = useState<BrowseSlideStylesRequest | null>(null);
  const slideSelectionRef = useRef('');
  const [selectedDashboardPath, setSelectedDashboardPath] = useState<string | null>(null);
  const [selectedFiles, setSelectedFiles] = useState<Set<string>>(new Set());
  const [dashboardArtifactsByPath, setDashboardArtifactsByPath] = useState<Record<string, DashboardArtifactInfo>>({});
  const [fileContent, setFileContent] = useState('');
  const nativeDocxRef = useRef<NativeDocxEditorHandle>(null);
  const [nativeDocxState, setNativeDocxState] = useState<NativeDocxEditorState>({ dirty: false, saving: false, error: null });
  const isNativeDocx = /\.docx$/i.test(selectedFile?.name || '');
  const [fileSaveStatus, setFileSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [conversationMessages, setConversationMessages] = useState<Record<string, ConversationMessage[]>>({});
  const [chatMessage, setChatMessage] = useState('');
  const [annotationChatFocusKey, setAnnotationChatFocusKey] = useState(0);
  const handledAnnotationFile = useRef<string | null>(null);
  const [chatAttachments, setChatAttachments] = useState<ChatComposerAttachment[]>([]);
  const [internetSearchEnabled, setInternetSearchEnabled] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [shareWorkspace, setShareWorkspace] = useState<Workspace | null>(null);
  const [collaborationWorkspace, setCollaborationWorkspace] = useState<Workspace | null>(null);
  // Release B (F8): open the collaboration dialog focused on a specific object
  // (proposal or annotation on any file) when a thread's linked item is opened.
  const [collaborationObjectId, setCollaborationObjectId] = useState<string | null>(null);
  const [publishWorkspaceTarget, setPublishWorkspaceTarget] = useState<Workspace | null>(null);
  const [historyWorkspaceTarget, setHistoryWorkspaceTarget] = useState<Workspace | null>(null);
  const [withdrawWorkspaceTarget, setWithdrawWorkspaceTarget] = useState<Workspace | null>(null);
  const [reviewChangesWorkspace, setReviewChangesWorkspace] = useState<Workspace | null>(null);
  const [draftSyncWorkspace, setDraftSyncWorkspace] = useState<Workspace | null>(null);
  const [draftSyncConflicts, setDraftSyncConflicts] = useState<PublicationConflict[]>([]);
  const [syncingDraftWorkspaceId, setSyncingDraftWorkspaceId] = useState<string | null>(null);
  const [lifecycleBusyWorkspaceId, setLifecycleBusyWorkspaceId] = useState<string | null>(null);
  const [explicitWorkspaceOpen, setExplicitWorkspaceOpen] = useState<{
    workspaceId: string;
    sequence: number;
  } | null>(null);
  const [draftSyncError, setDraftSyncError] = useState('');
  const [publishedVersionView, setPublishedVersionView] = useState<PublishedVersionSelection | null>(null);
  /**
   * Published versions are immutable snapshots. While one is selected the canvas is read-only,
   * independently of the workspace permissions that normally drive editability.
   */
  const isPublishedMode = isPublishedVersionMode(publishedVersionView, selectedWorkspace);
  const canMutateContent = canMutateWorkspaceContent(selectedWorkspace, publishedVersionView);
  const canRecordMeeting = canMutateContent && selectedWorkspace?.visibility !== 'team';
  const [meetingSession, setMeetingSession] = useState<{ workspace: Workspace } | null>(null);
  const [unfinishedMeeting, setUnfinishedMeeting] = useState(false);
  const [confirmMeetingSignOut, setConfirmMeetingSignOut] = useState(false);
  const shouldProtectMeeting = meetingSession !== null && unfinishedMeeting;
  const meetingNavigation = useBlocker(({ currentLocation, nextLocation }) =>
    shouldProtectMeeting && currentLocation.pathname !== nextLocation.pathname,
  );
  const [showMeeting, setShowMeeting] = useState(false);
  const [meetingSlot, setMeetingSlot] = useState<HTMLDivElement | null>(null);
  const meetingSlotRef = useRef<HTMLDivElement | null>(null);
  const attachMeetingSlot = useCallback((slot: HTMLDivElement | null) => {
    meetingSlotRef.current = slot;
    setMeetingSlot(slot);
  }, []);
  const canSyncSelectedDraft = isDraftSyncActionable(selectedWorkspace);

  // Release B (F8): a thread's linked-items panel asks to open the ORIGINAL
  // collaboration object (proposal or annotation on any file) via this event.
  // We open the collaboration dialog focused on that object, which loads the
  // authorized object + its existing discussion without duplicating replies.
  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ objectId?: string; workspaceId?: string }>).detail;
      if (!detail?.objectId || !selectedWorkspace) return;
      // Ignore an event meant for a different workspace (stale context).
      if (detail.workspaceId && detail.workspaceId !== selectedWorkspace.id) return;
      setCollaborationObjectId(detail.objectId);
      setCollaborationWorkspace(selectedWorkspace);
    };
    window.addEventListener('helpudoc-open-collaboration-object', handler as EventListener);
    return () => window.removeEventListener('helpudoc-open-collaboration-object', handler as EventListener);
  }, [selectedWorkspace]);
  const [personas, setPersonas] = useState(DEFAULT_PERSONAS);
  useEffect(() => {
    const controller = new AbortController();
    async function loadDeploymentProfile() {
      try {
        const response = await fetch('/deployment-profile.json', {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!response.ok) return;
        const profile: unknown = await response.json();
        if (!controller.signal.aborted) setPersonas(deploymentPersonas(profile));
      } catch {
        // Optional deployment features stay hidden when the profile is unavailable.
      }
    }
    void loadDeploymentProfile();
    return () => controller.abort();
  }, []);
  const [selectedPersona, setSelectedPersona] = useState(DEFAULT_PERSONA_NAME);
  const [isEditMode, setIsEditMode] = useState(false);
  const [canvasZoom, setCanvasZoom] = useState(1);
  const [isLumoVisible, setIsLumoVisible] = useState(loadLumoVisibility);
  const [isAgentPaneVisible, setIsAgentPaneVisible] = useState(true);
  const [isFilePaneVisible, setIsFilePaneVisible] = useState(true);
  const [isFileActionMenuOpen, setIsFileActionMenuOpen] = useState(false);
  const [showSystemFiles, setShowSystemFiles] = useState(false);
  const [conversationStreaming, setConversationStreaming] = useState<Record<string, boolean>>({});
  const [isAgentPaneFullScreen, setIsAgentPaneFullScreen] = useState(false);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [conversationHistory, setConversationHistory] = useState<ConversationSummary[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [activeConversationPersona, setActiveConversationPersona] = useState<string | null>(null);
  const [isDrivePickerOpen, setIsDrivePickerOpen] = useState(false);
  const [isDriveImporting, setIsDriveImporting] = useState(false);
  const [workspaceFileDialog, setWorkspaceFileDialog] = useState<WorkspaceFileDialogState | null>(null);
  const [isLandingAttachmentMenuOpen, setIsLandingAttachmentMenuOpen] = useState(false);
  const [isLandingWorkspacePickerOpen, setIsLandingWorkspacePickerOpen] = useState(false);
  const [landingWorkspaceQuery, setLandingWorkspaceQuery] = useState('');
  const [isMobileViewport, setIsMobileViewport] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia(MOBILE_WORKSPACE_QUERY).matches : false,
  );
  const [mobileSurface, setMobileSurface] = useState<MobileWorkspaceSurface>('chat');
  const [isMobileWorkspaceSheetOpen, setIsMobileWorkspaceSheetOpen] = useState(false);
  const streamAbortMapRef = useRef<Map<string, AbortController>>(new Map());
  const conversationMessagesRef = useRef<Record<string, ConversationMessage[]>>({});
  const chatAttachmentsRef = useRef<ChatComposerAttachment[]>([]);
  const agentMessageBufferRef = useRef<Map<ConversationMessage['id'], string>>(new Map());
  const agentChunkBufferRef = useRef<Map<string, Map<number, string>>>(new Map());
  const agentChunkFlushTimerRef = useRef<number | null>(null);
  const lastUserMessageMapRef = useRef<Record<string, string>>({});
  const activeRunsRef = useRef<Record<string, ActiveRunInfo>>({});
  const lastPersistAttemptRef = useRef<Record<string, number>>({});
  const lastReconciledRunStatusRef = useRef<Record<string, string>>({});
  const persistInFlightRef = useRef<Set<string>>(new Set());
  const pendingReconcileRef = useRef<Record<string, ActiveRunInfo>>({});
  const stopRequestedRef = useRef(false);
  const sendLockRef = useRef(false);
  const chatInputRef = useRef<HTMLTextAreaElement | null>(null);
  const attachmentInputRef = useRef<HTMLInputElement | null>(null);
  const fileUploadInputRef = useRef<HTMLInputElement | null>(null);
  const folderUploadInputRef = useRef<HTMLInputElement | null>(null);
  const fileActionMenuRef = useRef<HTMLDivElement | null>(null);
  const landingWorkspacePickerRef = useRef<HTMLDivElement | null>(null);
  const workspaceNameInputRef = useRef<HTMLInputElement | null>(null);
  const autoSaveTimerRef = useRef<number | null>(null);
  const pendingAutoSaveRef = useRef<Promise<boolean> | null>(null);
  const lastAutoSavedContentRef = useRef<string>('');
  // Release B (F8): unsaved-canvas guard for anchored annotations, derived
  // INDEPENDENTLY of edit mode — switching a dirty text buffer to preview must
  // still block a false exact-version pin (round42). Dirty when the native docx
  // editor is dirty/saving, or the text buffer differs from the exact
  // last-successfully-saved baseline.
  const canvasDirty =
    nativeDocxState.dirty ||
    nativeDocxState.saving ||
    (selectedFile !== null && !isNativeDocx && fileContent !== lastAutoSavedContentRef.current);
  const fileContentRequestIdRef = useRef(0);
  const workspaceFilesRequestIdRef = useRef(0);
  const workspaceFileRefreshTimerRef = useRef<number | null>(null);
  // autoReviewCopyInFlightRef removed: auto-provisioning is no longer triggered on workspace selection.
  const [isMentionOpen, setIsMentionOpen] = useState(false);
  const [mentionQuery, setMentionQuery] = useState('');
  const [mentionTriggerIndex, setMentionTriggerIndex] = useState<number | null>(null);
  const [mentionCursorPosition, setMentionCursorPosition] = useState<number | null>(null);
  const [mentionSelectedIndex, setMentionSelectedIndex] = useState(0);
  const [isCommandOpen, setIsCommandOpen] = useState(false);
  const [commandQuery, setCommandQuery] = useState('');
  const [commandTriggerIndex, setCommandTriggerIndex] = useState<number | null>(null);
  const [commandCursorPosition, setCommandCursorPosition] = useState<number | null>(null);
  const [commandSelectedIndex, setCommandSelectedIndex] = useState(0);
  const [expandedToolMessages, setExpandedToolMessages] = useState<Set<ConversationMessage['id']>>(new Set());
  const [pendingRerunConfirmation, setPendingRerunConfirmation] = useState<PendingRerunConfirmation | null>(null);

  const landingFilteredWorkspaces = useMemo(() => {
    const query = landingWorkspaceQuery.trim().toLowerCase();
    if (!query) {
      return workspaces.filter((workspace) => getWorkspaceLifecycleStatus(workspace) !== 'trashed');
    }
    return workspaces.filter((workspace) => (
      getWorkspaceLifecycleStatus(workspace) !== 'trashed'
      && workspace.name.toLowerCase().includes(query)
    ));
  }, [landingWorkspaceQuery, workspaces]);
  const landingUserName = useMemo(() => {
    const normalized = authUser?.name?.trim();
    if (!normalized) {
      return '';
    }
    return normalized.split(/\s+/)[0] || normalized;
  }, [authUser?.name]);
  const landingPersonas = useMemo(
    () => [...personas].sort((left, right) => {
      const leftIndex = LANDING_PERSONA_ORDER.indexOf(left.name);
      const rightIndex = LANDING_PERSONA_ORDER.indexOf(right.name);
      return (leftIndex === -1 ? Number.MAX_SAFE_INTEGER : leftIndex)
        - (rightIndex === -1 ? Number.MAX_SAFE_INTEGER : rightIndex);
    }),
    [personas],
  );
  const [copiedImageUrl, setCopiedImageUrl] = useState(false);
  const [copiedWorkspaceContent, setCopiedWorkspaceContent] = useState(false);
  const [copiedPublicUrlFileId, setCopiedPublicUrlFileId] = useState<string | null>(null);
  const [copiedMessageId, setCopiedMessageId] = useState<ConversationMessage['id'] | null>(null);
  const [availableSkills, setAvailableSkills] = useState<SkillDefinition[]>([]);
  const [availableMcpServers, setAvailableMcpServers] = useState<Array<{ name: string; description?: string }>>([]);
  const [availablePlugins, setAvailablePlugins] = useState<PluginDefinition[]>([]);
  const [interruptInputByMessageId, setInterruptInputByMessageId] = useState<Record<string, string>>({});
  const [interruptStructuredAnswersByMessageId, setInterruptStructuredAnswersByMessageId] = useState<
    Record<string, InterruptAnswersByQuestionId>
  >({});
  const [interruptSelectedChoicesByMessageId, setInterruptSelectedChoicesByMessageId] = useState<Record<string, string[]>>({});
  const [interruptSubmittingByMessageId, setInterruptSubmittingByMessageId] = useState<Record<string, boolean>>({});
  const [interruptErrorByMessageId, setInterruptErrorByMessageId] = useState<Record<string, string>>({});
  const [conversationAttentionById, setConversationAttentionById] = useState<Record<string, ConversationAttentionState>>({});
  const resumeInFlightRef = useRef<Set<string>>(new Set());
  const resumeAttemptedRef = useRef<Set<string>>(new Set());
  const theme = useMemo(() => buildAppTheme(colorMode), [colorMode]);

  const resetWorkspaceArtifactState = useCallback(() => {
    // Invalidate in-flight reads before clearing the canvas so a response from the
    // previous workspace cannot repopulate it after the workspace has changed.
    fileContentRequestIdRef.current += 1;
    workspaceFilesRequestIdRef.current += 1;
    if (workspaceFileRefreshTimerRef.current !== null) {
      window.clearTimeout(workspaceFileRefreshTimerRef.current);
      workspaceFileRefreshTimerRef.current = null;
    }
    if (autoSaveTimerRef.current) {
      window.clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    lastAutoSavedContentRef.current = '';
    setFiles([]);
    setWorkspaceKnowledge([]);
    setFolderPaths([]);
    setSelectedFile(null);
    setSelectedFileDetails(null);
    setSelectedDashboardPath(null);
    setSelectedFiles(new Set());
    setDashboardArtifactsByPath({});
    setFileContent('');
    setPublishedVersionView(null);
    setIsEditMode(false);
    setCanvasZoom(1);
    setCopiedImageUrl(false);
    setCopiedWorkspaceContent(false);
    setCopiedPublicUrlFileId(null);
    setIsFileActionMenuOpen(false);
    setWorkspaceFileDialog(null);
  }, []);

  const markPrivateWorkspaceChanged = useCallback((workspaceId: string) => {
    const update = (workspace: Workspace): Workspace => {
      if (workspace.id !== workspaceId) return workspace;
      if (workspace.visibility === 'team') {
        return { ...workspace, publicationStatus: 'changes_to_publish' };
      }
      const publicationStatus = workspace.publicationStatus === 'detached'
        ? 'detached'
        : !workspace.linkedTeamWorkspaceId
          ? 'private_draft'
          : workspace.publicationStatus === 'team_updates_available'
            ? 'review_needed'
            : workspace.publicationStatus === 'review_needed'
              ? 'review_needed'
              : 'changes_to_publish';
      return { ...workspace, publicationStatus };
    };
    setWorkspaces((current) => current.map(update));
    setSelectedWorkspace((current) => current ? update(current) : current);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return undefined;
    }
    const media = window.matchMedia(MOBILE_WORKSPACE_QUERY);
    const syncViewport = () => setIsMobileViewport(media.matches);
    syncViewport();
    media.addEventListener('change', syncViewport);
    return () => media.removeEventListener('change', syncViewport);
  }, []);

  useEffect(() => {
    selectedWorkspaceIdRef.current = selectedWorkspace?.id ?? null;
  }, [selectedWorkspace]);

  useEffect(() => {
    chatAttachmentsRef.current = chatAttachments;
  }, [chatAttachments]);

  useEffect(() => () => {
    chatAttachmentsRef.current.forEach(revokeLocalAttachmentPreview);
  }, []);

  useEffect(() => {
    if (!isFileActionMenuOpen) {
      return;
    }

    const handlePointerDown = (event: MouseEvent) => {
      const menu = fileActionMenuRef.current;
      if (menu && event.target instanceof Node && menu.contains(event.target)) {
        return;
      }
      setIsFileActionMenuOpen(false);
    };

    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [isFileActionMenuOpen]);

  useEffect(() => {
    if (!isLandingWorkspacePickerOpen) {
      return;
    }

    const handlePointerDown = (event: MouseEvent) => {
      const picker = landingWorkspacePickerRef.current;
      if (picker && event.target instanceof Node && picker.contains(event.target)) {
        return;
      }
      setIsLandingWorkspacePickerOpen(false);
    };

    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [isLandingWorkspacePickerOpen]);

  const messages = useMemo(
    () => (activeConversationId ? conversationMessages[activeConversationId] || [] : []),
    [activeConversationId, conversationMessages],
  );
  const hasRunningAgentMessage = useMemo(
    () =>
      messages.some(
        (message) => message.sender === 'agent' && message.metadata?.status === 'running',
      ),
    [messages],
  );
  const hasPendingInterruptMessage = useMemo(
    () =>
      messages.some(
        (message) =>
          message.sender === 'agent' &&
          (Boolean(message.metadata?.pendingInterrupt) || message.metadata?.status === 'awaiting_approval'),
      ),
    [messages],
  );
  const isStreaming = useMemo(
    () =>
      !hasPendingInterruptMessage &&
      ((activeConversationId ? conversationStreaming[activeConversationId] || false : false) || hasRunningAgentMessage),
    [activeConversationId, conversationStreaming, hasPendingInterruptMessage, hasRunningAgentMessage],
  );
  const generatedPromptSuggestion = usePromptSuggestion(
    messages,
    `${selectedWorkspace?.id || ''}:${activeConversationId || ''}`,
    isStreaming || hasPendingInterruptMessage,
  );
  const starterContextRevision = useMemo(() => JSON.stringify([
    files.map(file => [file.id, file.name, file.currentVersionId]),
    conversationHistory.map(conversation => [conversation.id, conversation.title, conversation.updatedAt]),
  ]), [files, conversationHistory]);
  const workspaceStarterPrompts = useWorkspaceStarterPrompts(
    selectedWorkspace,
    isLandingPageVisible && !isMobileViewport && !isPublishedMode,
    starterContextRevision,
  );
  const starterPrompts = workspaceStarterPrompts.length
    ? workspaceStarterPrompts.map(item => ({ ...item, icon: Sparkles })) : STARTER_PROMPTS;
  const systemFiles = useMemo(() => files.filter(isSystemFile), [files]);
  const fileStatusById = useMemo(() => {
    const byId: Record<string, { status: FileStatus; drift: boolean }> = {};
    for (const file of files) {
      const status = (file.status || 'draft') as FileStatus;
      const decidedAt = status === 'published' ? file.publishedAtVersion : file.approvedAtVersion;
      byId[String(file.id)] = {
        status,
        // Approval attaches to a version; if the content moved on, say so.
        drift: Boolean(decidedAt) && Number(decidedAt) !== Number(file.version ?? 0),
      };
    }
    return byId;
  }, [files]);

  const fileStatusCounts = useMemo(() => {
    const counts: Record<FileStatus, number> = {
      draft: 0, in_review: 0, approved: 0, published: 0,
    };
    for (const entry of Object.values(fileStatusById)) counts[entry.status] += 1;
    return counts;
  }, [fileStatusById]);

  const visibleFiles = useMemo(
    () => (showSystemFiles ? files : files.filter((file) => !isSystemFile(file))),
    [files, showSystemFiles],
  );
  const visibleFolderPaths = useMemo(
    () => (showSystemFiles ? folderPaths : folderPaths.filter((path) => !isSystemFile({ id: `folder:${path}`, name: path }))),
    [folderPaths, showSystemFiles],
  );
  const visibleFileIds = useMemo(() => new Set(visibleFiles.map((file) => String(file.id))), [visibleFiles]);
  const hiddenFileCount = systemFiles.length;
  const persistActiveRuns = useCallback((runs: Record<string, ActiveRunInfo>) => {
    activeRunsRef.current = runs;
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(ACTIVE_RUNS_STORAGE_KEY, JSON.stringify(runs));
      } catch (error) {
        console.error('Failed to persist active runs', error);
      }
    }
  }, []);

  const statusFilteredFiles = useMemo(() => (
    fileStatusFilter === 'all'
      ? visibleFiles
      : visibleFiles.filter((file) => (file.status || 'draft') === fileStatusFilter)
  ), [visibleFiles, fileStatusFilter]);


  const setConversationAttention = useCallback((
    conversationId: string,
    status: Exclude<AgentRunStatus, 'queued'>,
    label?: string,
  ) => {
    if (!conversationId) {
      return;
    }
    setConversationAttentionById((prev) => ({
      ...prev,
      [conversationId]: {
        status,
        label: trimMilestone(label),
        updatedAt: new Date().toISOString(),
      },
    }));
  }, []);

  const removeConflictingRuns = useCallback((runs: Record<string, ActiveRunInfo>, runInfo: ActiveRunInfo) => {
    const next = { ...runs };
    Object.entries(next).forEach(([candidateRunId, candidate]) => {
      if (candidateRunId === runInfo.runId) {
        return;
      }
      if (candidate.conversationId === runInfo.conversationId && candidate.turnId === runInfo.turnId) {
        delete next[candidateRunId];
        delete lastPersistAttemptRef.current[candidateRunId];
        delete pendingReconcileRef.current[candidateRunId];
        resumeInFlightRef.current.delete(candidateRunId);
        resumeAttemptedRef.current.delete(candidateRunId);
      }
    });
    return next;
  }, []);

  const registerActiveRun = useCallback((runInfo: ActiveRunInfo) => {
    const next = {
      ...removeConflictingRuns(activeRunsRef.current, runInfo),
      [runInfo.runId]: runInfo,
    };
    persistActiveRuns(next);
  }, [persistActiveRuns, removeConflictingRuns]);

  const removeActiveRun = useCallback((runId: string) => {
    if (!activeRunsRef.current[runId]) return;
    const next = { ...activeRunsRef.current };
    delete next[runId];
    persistActiveRuns(next);
    delete lastPersistAttemptRef.current[runId];
    resumeInFlightRef.current.delete(runId);
    resumeAttemptedRef.current.delete(runId);
  }, [persistActiveRuns]);

  const removeActiveRunsForTurn = useCallback((conversationId: string, turnId?: string, keepRunId?: string) => {
    if (!turnId) {
      return;
    }
    const next = { ...activeRunsRef.current };
    let changed = false;
    Object.entries(next).forEach(([candidateRunId, candidate]) => {
      if (candidateRunId === keepRunId) {
        return;
      }
      if (candidate.conversationId === conversationId && candidate.turnId === turnId) {
        delete next[candidateRunId];
        delete pendingReconcileRef.current[candidateRunId];
        resumeInFlightRef.current.delete(candidateRunId);
        resumeAttemptedRef.current.delete(candidateRunId);
        changed = true;
      }
    });
    if (changed) {
      persistActiveRuns(next);
    }
  }, [persistActiveRuns]);

  const getActiveRunForConversation = useCallback((conversationId: string | null) => {
    if (!conversationId) {
      return null;
    }
    const runs = Object.values(activeRunsRef.current);
    const active = runs.find((run) =>
      run.conversationId === conversationId &&
      (run.status === 'running' || run.status === 'awaiting_approval')
    ) || null;
    if (!active) {
      return null;
    }
    const messages = conversationMessagesRef.current[conversationId] || [];
    const hasPlaceholder = messages.some((message) =>
      message.id === active.placeholderId ||
      (message.sender === 'agent' && message.metadata?.runId === active.runId)
    );
    if (!hasPlaceholder) {
      removeActiveRun(active.runId);
      return null;
    }
    return active;
  }, [removeActiveRun]);

  const findRunIdForMessage = useCallback((message: ConversationMessage): string | undefined => {
    const metadataRunId = (message.metadata as ConversationMessageMetadata | undefined)?.runId;
    if (metadataRunId) {
      return metadataRunId;
    }
    const runs = Object.values(activeRunsRef.current);
    const exactRun = runs.find((run) => run.runId === message.id || run.placeholderId === message.id);
    if (exactRun?.runId) {
      return exactRun.runId;
    }
    const sameTurnRun = runs.find(
      (run) => run.conversationId === message.conversationId && message.turnId && run.turnId === message.turnId,
    );
    if (sameTurnRun?.runId) {
      return sameTurnRun.runId;
    }
    const sameConversationRun = runs.find((run) => run.conversationId === message.conversationId);
    return sameConversationRun?.runId;
  }, []);

  const rebuildRunInfoForMessage = useCallback(async (message: ConversationMessage, runId: string): Promise<ActiveRunInfo> => {
    const status = await getRunStatus(runId);
    return {
      runId,
      conversationId: message.conversationId,
      workspaceId: status.workspaceId,
      persona: status.persona,
      turnId: message.turnId || status.turnId || generateTurnId(),
      placeholderId: message.id,
      status: status.status,
    };
  }, []);

  const markRunStreamLaunching = useCallback((runId: string) => {
    resumeAttemptedRef.current.add(runId);
    resumeInFlightRef.current.add(runId);
  }, []);

  useEffect(() => {
    applyColorModeToDocument(colorMode);
  }, [colorMode]);

  useEffect(() => {
    const storedRuns = loadActiveRunsFromStorage();
    persistActiveRuns(storedRuns);
  }, [persistActiveRuns]);

  useEffect(() => {
    if (showSystemFiles) {
      return;
    }
    setSelectedFiles((prev) => {
      let hasHiddenSelections = false;
      for (const id of prev) {
        if (!visibleFileIds.has(id)) {
          hasHiddenSelections = true;
          break;
        }
      }
      if (!hasHiddenSelections) {
        return prev;
      }
      const next = new Set<string>();
      for (const id of prev) {
        if (visibleFileIds.has(id)) {
          next.add(id);
        }
      }
      return next;
    });
  }, [showSystemFiles, visibleFileIds]);

  const toggleColorMode = useCallback(
    () => setColorMode((prev) => (prev === 'light' ? 'dark' : 'light')),
    []
  );
  const mentionSuggestions = useMemo<ChatMentionSuggestion[]>(() => {
    if (!isMentionOpen) {
      return [];
    }
    const normalized = mentionQuery.trim().toLowerCase();
    const kbOnly = normalized.startsWith('kb:');
    const searchTerm = kbOnly ? normalized.slice('kb:'.length).trimStart() : normalized;
    const fileSuggestions = kbOnly
      ? []
      : visibleFiles
          .filter((file) => !searchTerm || file.name.toLowerCase().includes(searchTerm))
          .map((file) => ({
            id: `file:${file.id}`,
            kind: 'file' as const,
            name: file.name,
            mention: `@${file.name}`,
            detail: file.mimeType?.split('/').pop() || file.name.split('.').pop() || 'file',
          }));
    // Documents are surfaced only through knowledge bases; individual sources
    // are no longer taggable. Bases use a "kb:" prefix + human-readable name.
    const knowledgeBaseSuggestions = knowledgeBaseCatalog
      .filter((kb) => kb.status === 'published')
      .filter((kb) => !searchTerm || kb.name.toLowerCase().includes(searchTerm))
      .map((kb) => ({
        id: `kb:${kb.id}`,
        kind: 'knowledgeBase' as const,
        name: kb.name,
        mention: `@kb:${kb.name}`,
        detail: 'knowledge base',
      }));
    return [...knowledgeBaseSuggestions, ...fileSuggestions].slice(0, 8);
  }, [visibleFiles, knowledgeBaseCatalog, isMentionOpen, mentionQuery]);

  const availableSkillMap = useMemo(() => {
    const map = new Map<string, SkillDefinition>();
    availableSkills.forEach((skill) => {
      const skillId = typeof skill.id === 'string' ? skill.id.trim() : '';
      if (skillId) {
        const normalizedSkillId = skillId.toLowerCase();
        map.set(normalizedSkillId, skill);
        if (normalizedSkillId.endsWith('-slides')) {
          map.set(normalizedSkillId.slice(0, -1), skill);
        }
        if (normalizedSkillId.endsWith('/slides')) {
          map.set(normalizedSkillId.slice(0, -1), skill);
        }
      }
    });
    return map;
  }, [availableSkills]);

  const availableMcpServerMap = useMemo(() => {
    const map = new Map<string, { name: string; description?: string }>();
    availableMcpServers.forEach((server) => {
      const serverId = typeof server.name === 'string' ? server.name.trim() : '';
      if (serverId) {
        map.set(serverId.toLowerCase(), server);
      }
    });
    return map;
  }, [availableMcpServers]);

  const commandSuggestions = useMemo<CommandSuggestion[]>(() => {
    if (!isCommandOpen) {
      return [] as CommandSuggestion[];
    }
    const rawQuery = commandQuery.toLowerCase();
    const normalized = rawQuery.trim();
    const humanizeEntityName = (value: string) => {
      const trimmed = value.trim();
      if (!trimmed || /\s/.test(trimmed) || !/[-_/]/.test(trimmed)) return trimmed;
      return trimmed
        .split(/[-_/]+/)
        .filter(Boolean)
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join(' ');
    };
    const toSkillSuggestion = (skill: SkillDefinition): CommandSuggestion => ({
      id: `skill:${skill.id}`,
      command: humanizeEntityName(skill.name || skill.id),
      insertCommand: `/skill ${skill.id}`,
      description: skill.description
        ? `/skill ${skill.id} · ${skill.description}`
        : `Use the ${skill.name || skill.id} skill`,
      category: 'Skills',
    });
    const toMcpSuggestion = (server: { name: string; description?: string }): CommandSuggestion => ({
      id: `mcp:${server.name}`,
      command: server.name,
      insertCommand: `/mcp ${server.name}`,
      description: server.description
        ? `/mcp ${server.name} · ${server.description}`
        : `Prefer tools from ${server.name}`,
      category: 'Data Sources',
    });
    const toPluginSuggestion = (plugin: PluginDefinition): CommandSuggestion => ({
      id: `plugin:${plugin.id}`,
      command: plugin.displayName,
      insertCommand: `/skill ${plugin.defaultSkillId}`,
      description: plugin.description || `Use the ${plugin.displayName} plugin`,
      category: 'Plugins',
    });
    if (!normalized) {
      const rootCommands = SLASH_COMMANDS.map((command) => ({ ...command }));
      const featuredPlugins = availablePlugins.slice(0, 4).map(toPluginSuggestion);
      const featuredSkills = availableSkills.slice(0, 5).map(toSkillSuggestion);
      const featuredMcpServers = availableMcpServers.slice(0, 3).map(toMcpSuggestion);
      return [...rootCommands, ...featuredPlugins, ...featuredSkills, ...featuredMcpServers];
    }
    const pluginMatch = rawQuery.match(/^plugin(?:\s+(.*))?$/);
    if (pluginMatch) {
      const filter = (pluginMatch[1] || '').trim();
      return availablePlugins
        .filter((plugin) => !filter
          || plugin.id.toLowerCase().includes(filter)
          || plugin.displayName.toLowerCase().includes(filter)
          || (plugin.description || '').toLowerCase().includes(filter))
        .slice(0, 8)
        .map(toPluginSuggestion);
    }
    const skillMatch = rawQuery.match(/^skill(?:\s+(.*))?$/);
    if (skillMatch) {
      const filter = (skillMatch[1] || '').trim();
      return availableSkills
        .filter((skill) => !filter || skill.id.toLowerCase().includes(filter) || (skill.name || '').toLowerCase().includes(filter))
        .slice(0, 8)
        .map(toSkillSuggestion);
    }
    const mcpMatch = rawQuery.match(/^mcp(?:\s+(.*))?$/);
    if (mcpMatch) {
      const filter = (mcpMatch[1] || '').trim();
      return availableMcpServers
        .filter((server) => !filter || server.name.toLowerCase().includes(filter))
        .slice(0, 8)
        .map(toMcpSuggestion);
    }
    const candidates: RankedCommandSuggestion[] = [
      ...SLASH_COMMANDS.map((command) => ({
        suggestion: { ...command },
        searchTerms: [command.command, command.description, command.id, 'command automation'],
      })),
      ...availablePlugins.map((plugin) => ({
        suggestion: toPluginSuggestion(plugin),
        boost: 30,
        searchTerms: [
          plugin.id,
          plugin.displayName,
          plugin.description || '',
          plugin.defaultSkillId,
          'plugin',
        ],
      })),
      ...availableSkills.map((skill) => ({
        suggestion: toSkillSuggestion(skill),
        boost: 60,
        searchTerms: [
          skill.id,
          skill.name,
          skill.description || '',
          skill.pluginId || '',
          skill.pluginName || '',
          'skill workflow',
        ],
      })),
      ...availableMcpServers.map((server) => ({
        suggestion: toMcpSuggestion(server),
        boost: 30,
        searchTerms: [server.name, server.description || '', 'mcp data source connection'],
      })),
    ];
    return rankSlashSearchCandidates(normalized, candidates);
  }, [availableMcpServers, availablePlugins, availableSkills, commandQuery, isCommandOpen]);

  const landingCommandGroups = useMemo(() => {
    const order = ['Creation', 'Plugins', 'Skills', 'Data Sources', 'Automation'];
    return order
      .map((category) => ({
        category,
        commands: commandSuggestions.filter((command) => getCommandCategory(command) === category),
      }))
      .filter((group) => group.commands.length > 0);
  }, [commandSuggestions]);

  const personaDisplayName = useMemo(() => {
    const personaId = activeConversationPersona || selectedPersona;
    if (!personaId) {
      return 'Agent';
    }
    const normalized = normalizePersonaName(personaId);
    const persona = personas.find((item) => item.name === normalized);
    return persona?.displayName || normalized;
  }, [activeConversationPersona, selectedPersona, personas]);

  const handleModeChange = useCallback(
    (event: ChangeEvent<HTMLSelectElement>) => {
      const nextPersona = normalizePersonaName(event.target.value);
      setSelectedPersona(nextPersona);
      setActiveConversationPersona(nextPersona);
    },
    [],
  );

  const handleLandingWorkspaceSelect = useCallback((workspace: Workspace) => {
    explicitWorkspaceOpenSequenceRef.current += 1;
    setExplicitWorkspaceOpen({
      workspaceId: workspace.id,
      sequence: explicitWorkspaceOpenSequenceRef.current,
    });
    setIsWorkspaceRenameActive(false);
    setWorkspaceNameDraft(workspace.name);
    if (selectedWorkspaceIdRef.current !== workspace.id || publishedVersionView) {
      resetWorkspaceArtifactState();
    } else {
      setPublishedVersionView(null);
    }
    setSelectedWorkspace(workspace);
    setLandingWorkspaceQuery('');
    setIsLandingWorkspacePickerOpen(false);
    void fetchRecentConversations(workspace.id, 1)
      .then((conversations) => {
        if (conversations.length) {
          setIsLandingPageVisible(false);
          setIsAgentPaneVisible(true);
        }
      })
      .catch((error) => {
        console.error('Failed to check selected workspace conversations', error);
      });
  }, [publishedVersionView, resetWorkspaceArtifactState]);

  const handleOpenLandingPage = useCallback(() => {
    setIsLandingPageVisible(true);
    setIsAgentPaneFullScreen(false);
    setIsHistoryOpen(false);
  }, []);

  const formatMessageTimestamp = useCallback((value?: string) => {
    if (!value) {
      return '';
    }
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      return '';
    }
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }, []);

  const markdownComponents = useMemo(
    () => ({
      ...createMarkdownComponents({
        workspaceId: selectedWorkspace?.id,
        colorMode: colorMode === 'dark' ? 'dark' : 'light',
        paragraphClassName: `mb-4 leading-relaxed ${colorMode === 'dark' ? 'text-slate-200' : 'text-slate-700'}`,
        inlineCodeClassName: colorMode === 'dark'
          ? 'rounded-md border border-slate-700/70 bg-slate-900/80 px-1.5 py-0.5 font-mono text-xs text-slate-100'
          : 'rounded-md border border-slate-200 bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-slate-800',
        codeBlockShell: ({ codeContent, languageLabel }) => (
          <CodeBlock
            code={codeContent}
            language={languageLabel.toLowerCase()}
            width="100%"
            container="section"
            isCollapsible
            collapsibleThreshold={18}
          />
        ),
      }),
      a({ ...props }: ComponentProps<'a'>) {
        return (
          <a
            {...props}
            target="_blank"
            rel="noreferrer"
            className="font-medium text-blue-600 underline decoration-2 underline-offset-2 hover:text-blue-500"
          />
        );
      },
    }),
    [colorMode, selectedWorkspace?.id]
  );

  const toggleToolActivityVisibility = useCallback((messageId: ConversationMessage['id']) => {
    setExpandedToolMessages((prev) => {
      const next = new Set(prev);
      if (next.has(messageId)) {
        next.delete(messageId);
      } else {
        next.add(messageId);
      }
      return next;
    });
  }, []);

  const handleCopyMessageText = useCallback(async (message: ConversationMessage) => {
    if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
      return;
    }
    const content = (message.text || message.thinkingText || '').trim();
    if (!content) {
      return;
    }
    try {
      await navigator.clipboard.writeText(content);
      setCopiedMessageId(message.id);
      window.setTimeout(
        () => setCopiedMessageId((current) => (current === message.id ? null : current)),
        1500
      );
    } catch (error) {
      console.error('Failed to copy message text', error);
    }
  }, []);

  const filePaneResize = useHorizontalPaneResize({
    storageKey: FILE_PANE_WIDTH_STORAGE_KEY,
    defaultWidth: DEFAULT_FILE_PANE_WIDTH,
    minWidth: MIN_FILE_PANE_WIDTH,
    maxWidth: MAX_FILE_PANE_WIDTH,
    enabled: isFilePaneVisible && !isAgentPaneFullScreen,
  });
  const agentPaneResize = useHorizontalPaneResize({
    storageKey: AGENT_PANE_WIDTH_STORAGE_KEY,
    defaultWidth: DEFAULT_AGENT_PANE_WIDTH,
    minWidth: MIN_AGENT_PANE_WIDTH,
    maxWidth: MAX_AGENT_PANE_WIDTH,
    enabled: isAgentPaneVisible && !isAgentPaneFullScreen,
  });

  const filePaneWidth = isFilePaneVisible ? filePaneResize.width : COLLAPSED_FILE_PANE_WIDTH;
  const agentPaneWidth = isAgentPaneFullScreen
    ? '100%'
    : isAgentPaneVisible
      ? agentPaneResize.width
      : COLLAPSED_AGENT_PANE_WIDTH;
  const isPaneResizing = filePaneResize.isResizing || agentPaneResize.isResizing;

  const layoutHeight = '100%';

  useEffect(() => {
    const prevBodyOverflow = document.body.style.overflow;
    const prevHtmlOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';

    return () => {
      document.body.style.overflow = prevBodyOverflow;
      document.documentElement.style.overflow = prevHtmlOverflow;
    };
  }, []);

  const agentPaneStyles: CSSProperties = {
    flexBasis: agentPaneWidth,
    width: agentPaneWidth,
    flexGrow: isAgentPaneFullScreen ? 1 : 0,
    flexShrink: isAgentPaneFullScreen ? 1 : 0,
    transition: isPaneResizing
      ? 'none'
      : 'flex-basis 0.35s ease, flex-grow 0.35s ease, width 0.35s ease',
  };
  const messageBubbleMaxWidth = isAgentPaneFullScreen ? '900px' : '720px';
  const isDarkMode = colorMode === 'dark';

  const activeFile = selectedDashboardPath ? null : (selectedFileDetails || selectedFile);
  const activeFileName = activeFile?.name ?? '';
  const activeDashboardPath = normalizeWorkspaceRelativePath(selectedDashboardPath || '');
  const isDashboardCanvas = Boolean(selectedDashboardPath);
  const activeDashboardArtifact = activeDashboardPath ? dashboardArtifactsByPath[activeDashboardPath] : undefined;
  const activeDashboardDisplayName = activeDashboardPath
    ? (activeDashboardArtifact?.title || activeDashboardPath.split('/').filter(Boolean).pop() || 'Dashboard')
    : '';
  const resolvedDashboardFolder = useMemo(
    () =>
      selectedDashboardPath
        ? resolveDashboardPackagePath(files, selectedDashboardPath)
          || normalizeWorkspaceRelativePath(selectedDashboardPath)
        : '',
    [files, selectedDashboardPath],
  );
  const normalizedFileName = activeFileName.toLowerCase();
  const isMarkdownFile = !!activeFile && MARKDOWN_FILE_EXTENSIONS.some((ext) => normalizedFileName.endsWith(ext));
  const isHtmlFile = !!activeFile && HTML_FILE_EXTENSIONS.some((ext) => normalizedFileName.endsWith(ext));
  const isSlideDeck = Boolean(activeFile && isHtmlSlideDeck(activeFile.name, fileContent));
  slideSelectionRef.current = `${selectedWorkspace?.id}:${activeFile?.id}`;
  const isImageFile = !!activeFile && IMAGE_FILE_EXTENSIONS.some((ext) => normalizedFileName.endsWith(ext));
  const canPrintOrDownloadFile = Boolean(activeFile && (isMarkdownFile || isHtmlFile));
  const canCopyImageUrl = Boolean(isImageFile && activeFile?.publicUrl);
  const canvasBlocks = useMemo<UIBlock[]>(() => {
    if (!activeFile) {
      return [];
    }
    return [
      {
        kind: 'file',
        id: activeFile.id,
        file: activeFile,
        content: fileContent,
      },
    ];
  }, [activeFile, fileContent]);
  const canvasTitle = resolveWorkspaceCanvasTitle({
    selectedDashboardPath,
    dashboardDisplayName: activeDashboardDisplayName,
    selectedFileName: selectedFile?.name,
  });
  const canZoomOutCanvas = canvasZoom > MIN_CANVAS_ZOOM;
  const canZoomInCanvas = canvasZoom < MAX_CANVAS_ZOOM;
  const handleCanvasZoomIn = useCallback(() => {
    setCanvasZoom((prev) => Math.min(MAX_CANVAS_ZOOM, Number((prev + CANVAS_ZOOM_STEP).toFixed(2))));
  }, []);
  const handleCanvasZoomOut = useCallback(() => {
    setCanvasZoom((prev) => Math.max(MIN_CANVAS_ZOOM, Number((prev - CANVAS_ZOOM_STEP).toFixed(2))));
  }, []);
  const handleCanvasZoomReset = useCallback(() => {
    setCanvasZoom(1);
  }, []);

  const handleDownloadActiveFile = useCallback(() => {
    if (!activeFile || !(isMarkdownFile || isHtmlFile)) {
      return;
    }
    const blob = new Blob([fileContent], {
      type: isMarkdownFile ? 'text/markdown;charset=utf-8' : 'text/html;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = activeFile.name;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }, [activeFile, fileContent, isHtmlFile, isMarkdownFile]);

  const handlePrintActiveFile = useCallback(() => {
    if (!activeFile || !(isMarkdownFile || isHtmlFile)) {
      return;
    }

    const wrapInDocument = (body: string) => `<!DOCTYPE html><html><head><meta charset="utf-8" /><title>${activeFile.name}</title><style>body{font-family:system-ui,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;padding:32px;line-height:1.6;color:#0f172a;}pre{background:#0f172a;color:#f8fafc;padding:12px 16px;border-radius:12px;overflow-x:auto;}code{font-family:'SFMono-Regular',Menlo,Monaco,Consolas,'Liberation Mono','Courier New',monospace;font-size:0.9em;}img{max-width:100%;height:auto;border-radius:8px;}h1,h2,h3,h4,h5,h6{margin-top:1.5em;}</style></head><body>${body}</body></html>`;

    const hasHtmlShell = /<html[\s>]/i.test(fileContent);
    const printableContent = isHtmlFile
      ? hasHtmlShell
        ? fileContent
        : wrapInDocument(fileContent)
      : wrapInDocument(
        renderToStaticMarkup(
          <ReactMarkdown remarkPlugins={[remarkGfm, remarkEditorHtml]} urlTransform={safeMarkdownUrlTransform}>{fileContent}</ReactMarkdown>
        )
      );

    const printWindow = window.open('', '_blank', 'width=900,height=700');
    if (!printWindow) {
      return;
    }
    printWindow.document.open();
    printWindow.document.write(printableContent);
    printWindow.document.close();
    printWindow.focus();
    setTimeout(() => {
      printWindow.print();
      printWindow.close();
    }, 300);
  }, [activeFile, fileContent, isHtmlFile, isMarkdownFile]);

  const handleCopyImageUrl = useCallback(async () => {
    if (!activeFile?.publicUrl || !navigator?.clipboard) {
      return;
    }
    try {
      await navigator.clipboard.writeText(activeFile.publicUrl);
      setCopiedImageUrl(true);
      window.setTimeout(() => setCopiedImageUrl(false), 1500);
    } catch (error) {
      console.error('Failed to copy image URL', error);
    }
  }, [activeFile]);

  const handleCopyWorkspaceContent = useCallback(async () => {
    if (!selectedFile || typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
      return;
    }
    try {
      await navigator.clipboard.writeText(fileContent);
      setCopiedWorkspaceContent(true);
      window.setTimeout(() => setCopiedWorkspaceContent(false), 1500);
    } catch (error) {
      console.error('Failed to copy workspace content', error);
    }
  }, [fileContent, selectedFile]);

  const handleCopyFilePublicUrl = useCallback(async (file: WorkspaceFile) => {
    if (!file.publicUrl || !navigator?.clipboard) {
      return;
    }
    try {
      await navigator.clipboard.writeText(file.publicUrl);
      setCopiedPublicUrlFileId(file.id);
      window.setTimeout(() => {
        setCopiedPublicUrlFileId((current) => (current === file.id ? null : current));
      }, 1500);
    } catch (error) {
      console.error('Failed to copy file public URL', error);
    }
  }, []);

  const applyWorkspaceFileUpdate = useCallback((_previousName: string, updated: WorkspaceFile) => {
    const mergeFile = (current: WorkspaceFile) => ({
      ...current,
      ...updated,
      content: updated.content ?? current.content,
    });

    setFiles((prev) => prev.map((item) => (item.id === updated.id ? mergeFile(item) : item)));
    setSelectedFile((prev) => (prev?.id === updated.id ? mergeFile(prev) : prev));
    setSelectedFileDetails((prev) => (prev?.id === updated.id ? mergeFile(prev) : prev));

  }, []);

  const handleRenameFile = async (file: WorkspaceFile) => {
    if (!selectedWorkspace) return;
    setWorkspaceFileDialog({ kind: 'rename-file', file, value: file.name, busy: false });
  };

  const handleRenameFolder = async (folder: { path: string; name: string; fileCount: number }) => {
    if (!selectedWorkspace || !folder.path) return;
    setWorkspaceFileDialog({ kind: 'rename-folder', folder, value: folder.name, busy: false });
  };

  const handleMoveFiles = async (filesToMove: WorkspaceFile[], destinationFolderPath: string) => {
    if (!selectedWorkspace || filesToMove.length === 0) {
      return;
    }

    const normalizedFolder = normalizeWorkspaceFolderPath(destinationFolderPath);
    const uniqueFiles = Array.from(
      new Map(filesToMove.map((file) => [file.id, file])).values(),
    ).filter((file) => !isDraftWorkspaceFile(file));

    for (const file of uniqueFiles) {
      const destinationPath = buildWorkspaceDestinationPath(file.name, normalizedFolder);
      if (destinationPath === file.name) {
        continue;
      }

      try {
        const updated = await renameFile(selectedWorkspace.id, file.id, { path: normalizedFolder });
        markPrivateWorkspaceChanged(selectedWorkspace.id);
        applyWorkspaceFileUpdate(file.name, updated);
      } catch (error) {
        console.error('Failed to move file:', error);
      }
    }

    if (normalizedFolder) {
      setFolderPaths((prev) => addFolderPath(prev, normalizedFolder));
    }
  };

  const handleMoveFolder = async (
    folder: { path: string; name: string; fileCount: number },
    destinationFolderPath: string,
  ) => {
    if (!selectedWorkspace || !folder.path) {
      return;
    }

    const sourceFolder = normalizeWorkspaceFolderPath(folder.path);
    const destinationParent = normalizeWorkspaceFolderPath(destinationFolderPath);
    const destinationFolder = destinationParent
      ? `${destinationParent}/${folder.name}`
      : folder.name;
    if (
      !sourceFolder
      || destinationFolder === sourceFolder
      || destinationFolder.startsWith(`${sourceFolder}/`)
    ) {
      return;
    }

    try {
      const moved = await moveFolder(selectedWorkspace.id, sourceFolder, destinationParent);
      markPrivateWorkspaceChanged(selectedWorkspace.id);
      const updatedFiles = Array.isArray(moved?.files) ? moved.files as WorkspaceFile[] : [];
      const updatedFilesById = new Map(updatedFiles.map((file) => [String(file.id), file]));
      const moveFilePath = (file: WorkspaceFile): WorkspaceFile => {
        const serverFile = updatedFilesById.get(String(file.id));
        if (serverFile) {
          return { ...file, ...serverFile, content: serverFile.content ?? file.content };
        }
        const nextName = replaceFolderPathPrefix(file.name || '', sourceFolder, destinationFolder);
        return nextName === file.name ? file : { ...file, name: nextName };
      };

      setFiles((prev) => prev.map(moveFilePath));
      setSelectedFile((prev) => (prev ? moveFilePath(prev) : prev));
      setSelectedFileDetails((prev) => (prev ? moveFilePath(prev) : prev));
      setFolderPaths((prev) => Array.from(new Set(
        prev.map((path) => replaceFolderPathPrefix(path, sourceFolder, destinationFolder)),
      )).sort((left, right) => left.localeCompare(right, undefined, { numeric: true, sensitivity: 'base' })));
      setSelectedDashboardPath((prev) => (prev ? replaceFolderPathPrefix(prev, sourceFolder, destinationFolder) : prev));
    } catch (error) {
      console.error('Failed to move folder:', error);
    }
  };

  const handleDeleteSingleFile = async (file: WorkspaceFile) => {
    const removeFromState = () => {
      setFiles((prev) => prev.filter((item) => item.id !== file.id));
      setSelectedFiles((prev) => {
        const next = new Set(prev);
        next.delete(file.id);
        return next;
      });
      if (selectedFile?.id === file.id) {
        setSelectedFile(null);
        setSelectedFileDetails(null);
        setFileContent('');
      }
    };

    if (isDraftWorkspaceFile(file)) {
      removeFromState();
      return;
    }
    if (!selectedWorkspace) return;
    setWorkspaceFileDialog({ kind: 'delete-file', file, busy: false });
  };

  const handleDeleteFolder = async (folder: { path: string; fileCount: number }) => {
    if (!selectedWorkspace || !folder.path) return;
    setWorkspaceFileDialog({ kind: 'delete-folder', folder, busy: false });
  };

  const filePaneStyles: CSSProperties = {
    width: filePaneWidth,
    minWidth: filePaneWidth,
    flexShrink: 0,
    transition: isPaneResizing ? 'none' : 'width 0.35s ease',
  };

  const workspacePaneStyles: CSSProperties = {
    flexGrow: isAgentPaneFullScreen ? 0 : 1,
    flexShrink: isAgentPaneFullScreen ? 0 : 1,
    flexBasis: 0,
    opacity: isAgentPaneFullScreen ? 0 : 1,
    pointerEvents: isAgentPaneFullScreen ? 'none' : 'auto',
    transition: 'flex-grow 0.35s ease, opacity 0.35s ease',
  };

  const setStreamingForConversation = useCallback((conversationId: string, value: boolean) => {
    setConversationStreaming((prev) => ({ ...prev, [conversationId]: value }));
  }, []);

  const updateMessagesForConversation = useCallback(
    (conversationId: string, updater: (prev: ConversationMessage[]) => ConversationMessage[]) => {
      if (!conversationId) {
        return;
      }
      const current = conversationMessagesRef.current[conversationId] || [];
      const updated = updater(current);
      const next = {
        ...conversationMessagesRef.current,
        [conversationId]: updated,
      };
      conversationMessagesRef.current = next;
      setConversationMessages((prev) => ({
        ...prev,
        [conversationId]: updated,
      }));
    },
    [],
  );

  const getConversationMessagesSnapshot = useCallback(
    (conversationId: string | null) => {
      if (!conversationId) return [];
      return conversationMessagesRef.current[conversationId] || [];
    },
    [],
  );

  const cancelStreamForConversation = useCallback(
    (conversationId?: string | null) => {
      if (!conversationId) {
        return;
      }
      const controller = streamAbortMapRef.current.get(conversationId);
      if (controller) {
        controller.abort();
        streamAbortMapRef.current.delete(conversationId);
      }
      setStreamingForConversation(conversationId, false);
    },
    [setStreamingForConversation],
  );

  const cancelAllStreams = useCallback(() => {
    streamAbortMapRef.current.forEach((controller) => controller.abort());
    streamAbortMapRef.current.clear();
    setConversationStreaming({});
  }, []);

  const handleStopStreaming = async () => {
    stopRequestedRef.current = true;
    const activeRun = getActiveRunForConversation(activeConversationId);
    if (activeRun) {
      updateMessagesForConversation(activeRun.conversationId, (prev) =>
        prev.map((message) => {
          if (message.sender !== 'agent') {
            return message;
          }
          const metadata = (message.metadata as ConversationMessageMetadata | undefined) || undefined;
          const matchesRun =
            metadata?.runId === activeRun.runId ||
            message.id === activeRun.placeholderId ||
            (activeRun.turnId && message.turnId === activeRun.turnId);
          if (!matchesRun) {
            return message;
          }
          return {
            ...message,
            metadata: {
              ...(metadata || {}),
              runId: metadata?.runId || activeRun.runId,
              status: 'cancelled',
              pendingInterrupt: undefined,
            },
          };
        }),
      );
      await reconcileAgentProgress(
        { ...activeRun, status: 'cancelled' },
        'cancelled',
        {
          metadataOverride: {
            pendingInterrupt: undefined,
          },
        },
      ).catch((error) => {
        console.error('Failed to persist cancelled run state', error);
      });
      removeActiveRun(activeRun.runId);
      resumeInFlightRef.current.delete(activeRun.runId);
      resumeAttemptedRef.current.add(activeRun.runId);
      cancelRun(activeRun.runId).catch((error) => {
        console.error('Failed to cancel run', error);
      });
    }
    cancelStreamForConversation(activeConversationId);
  };

  const loadFilesForWorkspace = useCallback(async (
    workspaceId: string | null,
    options: { includePrivateData?: boolean } = {},
  ) => {
    if (!workspaceId) return;
    const requestId = workspaceFilesRequestIdRef.current + 1;
    workspaceFilesRequestIdRef.current = requestId;
    try {
      const [files, folders, knowledge, knowledgeBases] = await Promise.all([
        getFiles(workspaceId),
        getFolders(workspaceId),
        options.includePrivateData === false
          ? Promise.resolve([])
          : listAccessibleKnowledge().catch((error) => {
              console.error('Failed to load knowledge for workspace', error);
              return [];
            }),
        options.includePrivateData === false
          ? Promise.resolve([] as KnowledgeBaseSummary[])
          : fetchKnowledgeBaseCatalog().catch((error) => {
              console.error('Failed to load knowledge bases for workspace', error);
              return [] as KnowledgeBaseSummary[];
            }),
      ]);
      if (
        workspaceFilesRequestIdRef.current !== requestId
        || selectedWorkspaceIdRef.current !== workspaceId
      ) {
        return;
      }
      setFolderPaths(folders);
      setFiles(files);
      setWorkspaceKnowledge(Array.isArray(knowledge) ? knowledge : []);
      setKnowledgeBaseCatalog(Array.isArray(knowledgeBases) ? knowledgeBases : []);
    } catch (error) {
      if (
        workspaceFilesRequestIdRef.current !== requestId
        || selectedWorkspaceIdRef.current !== workspaceId
      ) {
        return;
      }
      console.error('Failed to load files for workspace', error);
    }
  }, []);

  const scheduleWorkspaceFilesRefresh = useCallback((workspaceId: string) => {
    if (selectedWorkspaceIdRef.current !== workspaceId) {
      return;
    }
    if (workspaceFileRefreshTimerRef.current !== null) {
      window.clearTimeout(workspaceFileRefreshTimerRef.current);
    }
    workspaceFileRefreshTimerRef.current = window.setTimeout(() => {
      workspaceFileRefreshTimerRef.current = null;
      if (selectedWorkspaceIdRef.current === workspaceId) {
        void loadFilesForWorkspace(workspaceId);
      }
    }, 400);
  }, [loadFilesForWorkspace]);

  const upsertDashboardPlaceholder = useCallback((artifact: DashboardArtifactInfo) => {
    const normalizedPath = normalizeWorkspaceRelativePath(artifact.dashboardPath);
    if (!normalizedPath || !selectedWorkspace) {
      return;
    }
    if (artifact.workspaceId && artifact.workspaceId !== selectedWorkspace.id) {
      return;
    }
    const draftId = `draft:${normalizedPath}/dashboard.meta.json`;
    const manifestPath = getDashboardManifestPath(normalizedPath);
    const placeholder: WorkspaceFile = {
      id: draftId,
      name: manifestPath,
      path: manifestPath,
      workspaceId: selectedWorkspace.id,
      storageType: 'local',
      mimeType: 'application/json',
      content: '',
    };
    setFiles((prev) => {
      if (prev.some((file) => normalizeWorkspaceRelativePath(file.path || file.name) === manifestPath)) {
        return prev;
      }
      return [placeholder, ...prev];
    });
    setSelectedDashboardPath((prev) => prev || normalizedPath);
    setSelectedFile(null);
    setSelectedFileDetails(null);
    setFileContent('');
  }, [selectedWorkspace]);

  const mergeDashboardArtifact = useCallback((artifact: DashboardArtifactInfo) => {
    const normalizedPath = normalizeWorkspaceRelativePath(artifact.dashboardPath);
    if (!normalizedPath) {
      return;
    }
    if (artifact.workspaceId && selectedWorkspace && artifact.workspaceId !== selectedWorkspace.id) {
      return;
    }
    const next: DashboardArtifactInfo = { ...artifact, dashboardPath: normalizedPath };
    setDashboardArtifactsByPath((prev) => ({
      ...prev,
      [normalizedPath]: next,
    }));
    if (next.status === 'generating' || next.status === 'ready') {
      upsertDashboardPlaceholder(next);
    }
    if (next.status === 'ready' && (!selectedDashboardPath || selectedDashboardPath === normalizedPath)) {
      setSelectedDashboardPath(normalizedPath);
      setSelectedFile(null);
      setSelectedFileDetails(null);
      setFileContent('');
    }
  }, [selectedDashboardPath, selectedWorkspace, upsertDashboardPlaceholder]);

  const handleDashboardFolderSelect = useCallback((dashboardPath: string) => {
    const normalizedPath = resolveDashboardPackagePath(files, dashboardPath);
    if (!normalizedPath) {
      return;
    }
    setShowMeeting(false);
    setSelectedDashboardPath(normalizedPath);
    setSelectedFile(null);
    setSelectedFileDetails(null);
    setFileContent('');
    setIsEditMode(false);
    setCanvasZoom(1);
  }, [files]);

  useEffect(() => {
    return () => {
      cancelAllStreams();
      if (workspaceFileRefreshTimerRef.current !== null) {
        window.clearTimeout(workspaceFileRefreshTimerRef.current);
        workspaceFileRefreshTimerRef.current = null;
      }
    };
  }, [cancelAllStreams]);

  useEffect(() => {
    conversationMessagesRef.current = conversationMessages;
  }, [conversationMessages]);

  useEffect(() => {
    setExpandedToolMessages(new Set());
  }, [activeConversationId]);

  useEffect(() => {
    if (!isAgentPaneVisible && isAgentPaneFullScreen) {
      setIsAgentPaneFullScreen(false);
    }
  }, [isAgentPaneVisible, isAgentPaneFullScreen]);

  useEffect(() => {
    if (!isAgentPaneVisible) {
      setIsHistoryOpen(false);
    }
  }, [isAgentPaneVisible]);

  useEffect(() => {
    if (!mentionSuggestions.length) {
      setMentionSelectedIndex(0);
    } else {
      setMentionSelectedIndex((current) =>
        Math.min(current, mentionSuggestions.length - 1)
      );
    }
  }, [mentionSuggestions.length]);

  useEffect(() => {
    if (!commandSuggestions.length) {
      setCommandSelectedIndex(0);
    } else {
      setCommandSelectedIndex((current) =>
        Math.min(current, commandSuggestions.length - 1)
      );
    }
  }, [commandSuggestions.length]);

  useEffect(() => {
    let cancelled = false;
    const workspaceId = selectedWorkspace?.id;
    if (!workspaceId) {
      setAvailableSkills([]);
      setAvailableMcpServers([]);
      setAvailablePlugins([]);
      return () => {
        cancelled = true;
      };
    }

    const loadSlashMetadata = async () => {
      try {
        const { skills, mcpServers, plugins, attachmentMaxBytes } = await fetchSlashMetadata(workspaceId);
        setAttachmentMaxBytes(attachmentMaxBytes);
        if (cancelled) {
          return;
        }
        setAvailableSkills(skills);
        setAvailableMcpServers(mcpServers);
        setAvailablePlugins(plugins || []);
      } catch (error) {
        console.error('Failed to load slash metadata', error);
      }
    };

    void loadSlashMetadata();

    return () => {
      cancelled = true;
    };
  }, [selectedWorkspace?.id]);

  const isFileEditable = (fileName: string): boolean => {
    const editableExtensions = [
      '.docx', '.md', '.mermaid', '.txt', '.json', '.html', '.css', '.js', '.ts', '.tsx', '.jsx',
      '.py', '.java', '.c', '.cpp', '.go', '.rs', '.php', '.rb', '.sh', '.yaml', '.yml', '.xml', '.sql', '.csv'
    ];
    const ext = fileName.slice(fileName.lastIndexOf('.')).toLowerCase();
    return editableExtensions.includes(ext);
  };

  const shouldForceEditMode = (fileName: string): boolean => {
    const normalizedName = normalizeFilePath(fileName).toLowerCase();
    if (
      normalizedName.endsWith('.plotly.json') ||
      normalizedName.endsWith('.plot.json') ||
      normalizedName.endsWith('.chart.json') ||
      normalizedName.endsWith('.plotly')
    ) {
      return false;
    }
    const ext = normalizedName.slice(normalizedName.lastIndexOf('.'));
    // Code files that are NOT md or html
    const codeExtensions = [
      '.js', '.ts', '.tsx', '.jsx', '.py', '.java', '.c', '.cpp', '.go', '.rs', '.php', '.rb', '.sh', '.yaml', '.yml', '.xml', '.sql', '.json', '.css'
    ];
    return codeExtensions.includes(ext);
  };

  const handleDrawerToggle = () => {
    setDrawerOpen(!drawerOpen);
  };

  const toggleAgentPaneFullScreen = () => {
    if (!isAgentPaneVisible) {
      setIsAgentPaneVisible(true);
    }
    setIsAgentPaneFullScreen((prev) => !prev);
  };

  const handleOpenAgentSettings = useCallback(() => {
    navigate('/settings');
  }, [navigate]);

  const signOutAndLeave = useCallback(async () => {
    setDrawerOpen(false);
    await signOut();
    navigate('/login', { replace: true });
  }, [navigate, signOut]);

  // Finish the requested transition once the recording is saved or discarded.
  useEffect(() => {
    if (shouldProtectMeeting) return;
    if (confirmMeetingSignOut) {
      setConfirmMeetingSignOut(false);
      void signOutAndLeave();
    } else if (meetingNavigation.state === 'blocked') {
      meetingNavigation.proceed();
    }
  }, [shouldProtectMeeting, confirmMeetingSignOut, meetingNavigation, signOutAndLeave]);

  const handleSignOut = () => {
    if (shouldProtectMeeting) setConfirmMeetingSignOut(true);
    else void signOutAndLeave();
  };

  const closeMention = useCallback(() => {
    setIsMentionOpen(false);
    setMentionQuery('');
    setMentionTriggerIndex(null);
    setMentionCursorPosition(null);
    setMentionSelectedIndex(0);
  }, []);

  const closeCommand = useCallback(() => {
    setIsCommandOpen(false);
    setCommandQuery('');
    setCommandTriggerIndex(null);
    setCommandCursorPosition(null);
    setCommandSelectedIndex(0);
  }, []);

  useEffect(() => {
    closeMention();
    closeCommand();
  }, [closeMention, closeCommand, selectedWorkspace]);

  const updateMentionState = useCallback(
    (value: string, cursor: number | null | undefined) => {
      if (!selectedWorkspace) {
        closeMention();
        return;
      }
      if (cursor === null || cursor === undefined) {
        closeMention();
        return;
      }
      const textBeforeCursor = value.slice(0, cursor);
      const mentionMatch = textBeforeCursor.match(/(^|[\s([{])@([^\s@]*)$/);
      if (!mentionMatch) {
        closeMention();
        return;
      }
      const query = mentionMatch[2] || '';
      const triggerIndex = cursor - query.length - 1; // include '@'
      setIsMentionOpen(true);
      setMentionQuery(query);
      setMentionTriggerIndex(triggerIndex);
      setMentionCursorPosition(cursor);
      setMentionSelectedIndex(0);
    },
    [closeMention, selectedWorkspace]
  );

  const updateCommandState = useCallback(
    (value: string, cursor: number | null | undefined) => {
      if (cursor === null || cursor === undefined) {
        closeCommand();
        return false;
      }
      const textBeforeCursor = value.slice(0, cursor);
      const resolvedPetMatch = textBeforeCursor.match(/^\s*\/pet\s+(on|off)$/i);
      if (resolvedPetMatch) {
        closeCommand();
        return false;
      }
      const resolvedDirectiveMatch = textBeforeCursor.match(/^\s*\/(skill|mcp)\s+([^\s]+)(?:\s+([\s\S]*))?$/i);
      if (resolvedDirectiveMatch) {
        const kind = resolvedDirectiveMatch[1]?.toLowerCase();
        const targetId = (resolvedDirectiveMatch[2] || '').trim().toLowerCase();
        const trailingPrompt = resolvedDirectiveMatch[3] || '';
        const targetExists =
          kind === 'skill'
            ? availableSkillMap.has(targetId)
            : kind === 'mcp'
              ? availableMcpServerMap.has(targetId)
              : false;
        if (targetExists && (trailingPrompt.trim().length > 0 || /\s$/.test(textBeforeCursor))) {
          closeCommand();
          return false;
        }
      }
      const commandMatch = textBeforeCursor.match(/(^|[\s([{])\/([^\n/]*)$/);
      if (!commandMatch) {
        closeCommand();
        return false;
      }
      const query = commandMatch[2] || '';
      const triggerIndex = cursor - query.length - 1;
      setIsCommandOpen(true);
      setCommandQuery(query);
      setCommandTriggerIndex(triggerIndex);
      setCommandCursorPosition(cursor);
      setCommandSelectedIndex(0);
      closeMention();
      return true;
    },
    [availableMcpServerMap, availableSkillMap, closeCommand, closeMention],
  );

  const updateAutocompleteState = useCallback(
    (value: string, cursor: number | null | undefined) => {
      const commandActive = updateCommandState(value, cursor);
      if (!commandActive) {
        updateMentionState(value, cursor);
      }
    },
    [updateCommandState, updateMentionState],
  );

  const handleSelectMention = useCallback(
    (suggestion: ChatMentionSuggestion) => {
      if (mentionTriggerIndex === null || mentionCursorPosition === null) {
        closeMention();
        return;
      }
      const mentionText = suggestion.mention;
      const before = chatMessage.slice(0, mentionTriggerIndex);
      const after = chatMessage.slice(mentionCursorPosition);
      const needsSpace = after.length === 0 || after.startsWith(' ') ? '' : ' ';
      const nextValue = `${before}${mentionText}${needsSpace}${after}`;
      setChatMessage(nextValue);
      closeMention();
      requestAnimationFrame(() => {
        if (chatInputRef.current) {
          const cursorPosition = before.length + mentionText.length + (needsSpace ? 1 : 0);
          chatInputRef.current.focus();
          chatInputRef.current.setSelectionRange(cursorPosition, cursorPosition);
        }
      });
    },
    [chatMessage, closeMention, mentionCursorPosition, mentionTriggerIndex]
  );

  const handleSelectCommand = useCallback(
    (command: CommandSuggestion) => {
      if (commandTriggerIndex === null || commandCursorPosition === null) {
        closeCommand();
        return;
      }
      const before = chatMessage.slice(0, commandTriggerIndex);
      const after = chatMessage.slice(commandCursorPosition);
      const executableCommand = command.insertCommand || command.command;
      const shouldKeepCommandMenuOpen = executableCommand === '/skill' || executableCommand === '/mcp';
      const isResolvedTarget = /^\/(?:skill|mcp)\s+\S+$/i.test(executableCommand);
      const insertedCommand = shouldKeepCommandMenuOpen || isResolvedTarget
        ? `${executableCommand} `
        : executableCommand;
      const needsSpace = after.length === 0 || after.startsWith(' ') || shouldKeepCommandMenuOpen || isResolvedTarget ? '' : ' ';
      const nextValue = `${before}${insertedCommand}${needsSpace}${after}`;
      setChatMessage(nextValue);
      requestAnimationFrame(() => {
        const cursorPosition = before.length + insertedCommand.length + (needsSpace ? 1 : 0);
        if (chatInputRef.current) {
          chatInputRef.current.focus();
          chatInputRef.current.setSelectionRange(cursorPosition, cursorPosition);
        }
        if (shouldKeepCommandMenuOpen) {
          updateCommandState(nextValue, cursorPosition);
        } else {
          closeCommand();
        }
      });
    },
    [chatMessage, closeCommand, commandCursorPosition, commandTriggerIndex, updateCommandState],
  );

  const parseSlashDirective = useCallback((rawMessage: string): ParsedSlashDirective => {
    const trimmed = rawMessage.trim();
    const petMatch = trimmed.match(/^\/pet\s+(on|off)$/i);
    if (petMatch) {
      const action = petMatch[1].toLowerCase() as 'on' | 'off';
      return {
        kind: 'pet',
        action,
        prompt: '',
        raw: trimmed,
      };
    }
    const skillMatch = trimmed.match(/^\/skill\s+([^\s]+)(?:\s+([\s\S]*))?$/i);
    if (skillMatch) {
      const requestedSkillId = (skillMatch[1] || '').trim();
      const resolvedSkill = requestedSkillId ? availableSkillMap.get(requestedSkillId.toLowerCase()) : undefined;
      return {
        kind: 'skill',
        skillId: resolvedSkill?.id || requestedSkillId,
        prompt: (skillMatch[2] || '').trim(),
        raw: trimmed,
      };
    }
    const mcpMatch = trimmed.match(/^\/mcp\s+([^\s]+)(?:\s+([\s\S]*))?$/i);
    if (mcpMatch) {
      return {
        kind: 'mcp',
        serverId: (mcpMatch[1] || '').trim(),
        prompt: (mcpMatch[2] || '').trim(),
        raw: trimmed,
      };
    }
    return {
      kind: 'none',
      prompt: trimmed,
      raw: trimmed,
    };
  }, [availableSkillMap]);

  const buildAgentPromptFromDirective = useCallback((directive: ParsedSlashDirective): string => {
    switch (directive.kind) {
      case 'skill':
        return [
          '<<<HELPUDOC_DIRECTIVE',
          JSON.stringify({ kind: 'skill', skillId: directive.skillId }),
          '>>>',
          directive.prompt || 'Continue with the selected skill.',
        ].join('\n');
      case 'mcp':
        return [
          '<<<HELPUDOC_DIRECTIVE',
          JSON.stringify({ kind: 'mcp', serverId: directive.serverId }),
          '>>>',
          directive.prompt || `Use ${directive.serverId} for this task.`,
        ].join('\n');
      case 'none':
      default:
        return directive.raw;
    }
  }, []);

  const commandTags = useMemo(() => {
    const directive = parseSlashDirective(chatMessage);
    if (directive.kind === 'skill' && directive.skillId) {
      return [{ id: 'skill', label: `Skill: ${directive.skillId}` }];
    }
    if (directive.kind === 'mcp' && directive.serverId) {
      return [{ id: 'mcp', label: `MCP: ${directive.serverId}` }];
    }
    return [] as Array<{ id: string; label: string }>;
  }, [chatMessage, parseSlashDirective]);

  const handleRemoveCommandTag = useCallback((tagId: string) => {
    const directive = parseSlashDirective(chatMessage);
    if (tagId === 'skill' && directive.kind === 'skill') {
      setChatMessage(directive.prompt);
      closeCommand();
      return;
    }
    if (tagId === 'mcp' && directive.kind === 'mcp') {
      setChatMessage(directive.prompt);
      closeCommand();
    }
  }, [chatMessage, closeCommand, parseSlashDirective]);

  const findMentionedFiles = useCallback(
    (value: string): WorkspaceFile[] => {
      if (!value) {
        return [];
      }
      const normalizedValue = normalizeFilePath(value);
      return visibleFiles.filter((file) => {
        const escapedName = escapeRegExp(normalizeFilePath(file.name));
        const mentionPattern = new RegExp(`(^|[\\s([{])@${escapedName}(?=$|[\\s)\\]}])`, 'i');
        return mentionPattern.test(normalizedValue);
      });
    },
    [visibleFiles],
  );

  const findMentionedKnowledge = useCallback(
    (value: string): Array<{ id: number; title: string; snapshotHash?: string | null }> => {
      if (!value) {
        return [];
      }
      return workspaceKnowledge.flatMap((item) => {
        if (item.metadata?.ingestion?.status !== 'published') {
          return [];
        }
        const mentionPattern = new RegExp(`(^|[\\s([{])@knowledge:${item.id}(?=$|[\\s)\\]}])`, 'i');
        return mentionPattern.test(value)
          ? [{ id: item.id, title: item.title }]
          : [];
      });
    },
    [workspaceKnowledge],
  );

  const findMentionedKnowledgeBases = useCallback(
    (value: string): Array<{ id: string; name: string }> => {
      if (!value) {
        return [];
      }
      // Longest names first so a base whose name is a prefix of another does not
      // shadow the more specific mention.
      return [...knowledgeBaseCatalog]
        .sort((left, right) => right.name.length - left.name.length)
        .flatMap((kb) => {
          if (kb.status !== 'published') {
            return [];
          }
          const mentionPattern = new RegExp(`(^|[\\s([{])@kb:${escapeRegExp(kb.name)}(?=$|[\\s)\\]}])`, 'i');
          return mentionPattern.test(value) ? [{ id: kb.id, name: kb.name }] : [];
        });
    },
    [knowledgeBaseCatalog],
  );

  const stripMentionedFilesFromPrompt = useCallback(
    (value: string): string => {
      if (!value) {
        return '';
      }
      let nextValue = normalizeFilePath(value);
      // Strip knowledge-base name mentions first (they can contain spaces that
      // would otherwise be misread as separate file mentions), longest-first.
      [...knowledgeBaseCatalog]
        .sort((left, right) => right.name.length - left.name.length)
        .forEach((kb) => {
          const mentionPattern = new RegExp(`(^|[\\s([{])@kb:${escapeRegExp(kb.name)}(?=$|[\\s)\\]}])`, 'gi');
          nextValue = nextValue.replace(mentionPattern, (_match, prefix: string) => prefix);
        });
      const filesByLongestNameFirst = [...visibleFiles].sort((left, right) => right.name.length - left.name.length);
      filesByLongestNameFirst.forEach((file) => {
        const escapedName = escapeRegExp(normalizeFilePath(file.name));
        const mentionPattern = new RegExp(`(^|[\\s([{])@${escapedName}(?=$|[\\s)\\]}])`, 'gi');
        nextValue = nextValue.replace(mentionPattern, (_match, prefix: string) => prefix);
      });
      workspaceKnowledge.forEach((item) => {
        const mentionPattern = new RegExp(`(^|[\\s([{])@knowledge:${item.id}(?=$|[\\s)\\]}])`, 'gi');
        nextValue = nextValue.replace(mentionPattern, (_match, prefix: string) => prefix);
      });
      return nextValue.replace(/\s{2,}/g, ' ').trim();
    },
    [visibleFiles, workspaceKnowledge, knowledgeBaseCatalog],
  );

  // Surface tagged knowledge bases, knowledge, and files as removable chips
  // above the composer — mirroring the /skill and /mcp directive chips.
  const mentionTags = useMemo(() => {
    const tags: Array<{ id: string; label: string }> = [];
    findMentionedKnowledgeBases(chatMessage).forEach((kb) => {
      tags.push({ id: `kb:${kb.id}`, label: `KB: ${kb.name}` });
    });
    findMentionedFiles(chatMessage).forEach((file) => {
      tags.push({ id: `file:${file.id}`, label: `File: ${file.name}` });
    });
    return tags;
  }, [chatMessage, findMentionedKnowledgeBases, findMentionedFiles]);

  const handleRemoveMentionTag = useCallback((tagId: string) => {
    setChatMessage((current) => {
      let pattern: RegExp | null = null;
      if (tagId.startsWith('kb:')) {
        const kb = knowledgeBaseCatalog.find((item) => `kb:${item.id}` === tagId);
        if (kb) pattern = new RegExp(`(^|[\\s([{])@kb:${escapeRegExp(kb.name)}(?=$|[\\s)\\]}])`, 'gi');
      } else if (tagId.startsWith('knowledge:')) {
        const id = tagId.slice('knowledge:'.length);
        pattern = new RegExp(`(^|[\\s([{])@knowledge:${id}(?=$|[\\s)\\]}])`, 'gi');
      } else if (tagId.startsWith('file:')) {
        const file = visibleFiles.find((item) => `file:${item.id}` === tagId);
        if (file) pattern = new RegExp(`(^|[\\s([{])@${escapeRegExp(file.name)}(?=$|[\\s)\\]}])`, 'gi');
      }
      if (!pattern) return current;
      return current.replace(pattern, (_match, prefix: string) => prefix).replace(/[ \t]{2,}/g, ' ');
    });
  }, [knowledgeBaseCatalog, visibleFiles]);

  const composerTags = useMemo(
    () => [...commandTags, ...mentionTags],
    [commandTags, mentionTags],
  );

  const handleRemoveComposerTag = useCallback((tagId: string) => {
    if (tagId === 'skill' || tagId === 'mcp') {
      handleRemoveCommandTag(tagId);
      return;
    }
    handleRemoveMentionTag(tagId);
  }, [handleRemoveCommandTag, handleRemoveMentionTag]);

  const deriveWorkspaceNameFromPrompt = useCallback((rawMessage = chatMessage): string | undefined => {
    const directive = parseSlashDirective(rawMessage);
    const source = stripMentionedFilesFromPrompt(directive.prompt || directive.raw)
      .replace(/@\S+/g, ' ')
      .replace(/https?:\/\/\S+/gi, ' ')
      .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
      .replace(/\s{2,}/g, ' ')
      .trim();
    if (!source) {
      return undefined;
    }

    const stopWords = new Set([
      'a', 'an', 'and', 'are', 'as', 'at', 'build', 'can', 'create', 'draft', 'for',
      'from', 'generate', 'help', 'in', 'make', 'me', 'of', 'on', 'please', 'prepare',
      'the', 'to', 'with',
    ]);
    const keywords = source
      .split(/\s+/)
      .map((word) => word.replace(/^-+|-+$/g, ''))
      .filter((word) => word && !stopWords.has(word.toLowerCase()))
      .slice(0, 5);
    const words = keywords.length ? keywords : source.split(/\s+/).slice(0, 5);
    const title = words
      .join(' ')
      .replace(/\b[\p{L}\p{N}][\p{L}\p{N}-]*/gu, (word) => {
        if (word.length <= 4 && word === word.toUpperCase()) {
          return word;
        }
        return word.charAt(0).toUpperCase() + word.slice(1);
      })
      .slice(0, 60)
      .trim();
    return title || undefined;
  }, [chatMessage, parseSlashDirective, stripMentionedFilesFromPrompt]);

  const toNumericFileId = (value: WorkspaceFile['id']): number | null => {
    if (typeof value === 'number') {
      return Number.isFinite(value) ? value : null;
    }
    const parsed = parseInt(String(value), 10);
    return Number.isNaN(parsed) ? null : parsed;
  };

  const toTaggedFileRef = (file: WorkspaceFile): TaggedFileRef | null => {
    const fileId = toNumericFileId(file.id);
    if (!fileId || fileId < 1) {
      return null;
    }
    const version = Number(file.version);
    const name = String(file.name || '').trim();
    return {
      fileId,
      ...(Number.isInteger(version) && version > 0 ? { version } : {}),
      ...(name ? { name } : {}),
    };
  };

  const supportsNativeTurnAttachment = (file: WorkspaceFile): boolean => {
    const mimeType = String(file.mimeType || '').trim().toLowerCase();
    return mimeType === 'application/pdf' || mimeType.startsWith('image/');
  };

  const refreshConversationHistory = useCallback(async (workspaceId: string) => {
    try {
      const conversations = await fetchRecentConversations(workspaceId, 5);
      setConversationHistory(conversations);
      return conversations;
    } catch (error) {
      console.error('Failed to load conversation history', error);
      setConversationHistory([]);
      return [] as ConversationSummary[];
    }
  }, []);

  const loadConversationMessages = useCallback(async (conversationId: string) => {
    try {
      const detail = await fetchConversationDetail(conversationId);
      const hydratedMessages = detail.messages
        .map(mergeMessageMetadata)
        .map((message) => {
          if (message.sender !== 'agent' || message.text?.trim()) {
            return message;
          }
          const synthesizedText = summarizeMessageFromToolEvents(
            message,
            (message.metadata as ConversationMessageMetadata | undefined)?.status,
          );
          return synthesizedText ? { ...message, text: synthesizedText } : message;
        });
      const filteredMessages = hydratedMessages.filter((message) => {
        if (message.sender !== 'agent') {
          return true;
        }
        if (message.text?.trim()) {
          return true;
        }
        if (message.thinkingText?.trim()) {
          return true;
        }
        if (message.toolEvents?.length) {
          return true;
        }
        return message.metadata?.status === 'running' || message.metadata?.status === 'awaiting_approval';
      });
      const buffer = agentMessageBufferRef.current;
      filteredMessages.forEach((message) => {
        if (message.sender === 'agent') {
          buffer.set(message.id, message.text || '');
        }
      });
      setConversationMessages((prev) => ({ ...prev, [conversationId]: filteredMessages }));
      const normalizedPersona = normalizePersonaName(detail.conversation.persona);
      setActiveConversationPersona(normalizedPersona);
      setSelectedPersona(normalizedPersona);
      const activeRunIds = new Set(
        filteredMessages
          .filter((message) =>
            message.sender === 'agent' &&
            message.metadata?.runId &&
            (message.metadata?.status === 'running' || message.metadata?.status === 'awaiting_approval')
          )
          .map((message) => message.metadata?.runId as string)
      );
      filteredMessages
        .filter((message) =>
          message.sender === 'agent' &&
          message.metadata?.runId &&
          (message.metadata?.status === 'running' || message.metadata?.status === 'awaiting_approval')
        )
        .forEach((activeAgentMessage) => {
          const runId = activeAgentMessage.metadata?.runId as string;
          if (activeRunsRef.current[runId]) {
            return;
          }
          const placeholderId = activeAgentMessage.id;
          const turnId = activeAgentMessage.turnId || generateTurnId();
          const status = (activeAgentMessage.metadata?.status || 'running') as AgentRunStatus;
          const runInfo: ActiveRunInfo = {
            runId,
            conversationId,
            workspaceId: detail.conversation.workspaceId,
            persona: detail.conversation.persona,
            turnId,
            placeholderId,
            status,
          };
          registerActiveRun(runInfo);
        });
      Object.values(activeRunsRef.current)
        .filter(
          (run) =>
            run.conversationId === conversationId &&
            (run.status === 'running' || run.status === 'awaiting_approval')
        )
        .forEach((run) => {
          if (!activeRunIds.has(run.runId)) {
            removeActiveRun(run.runId);
          }
        });
    } catch (error) {
      console.error('Failed to load conversation messages', error);
      setConversationMessages((prev) => ({ ...prev, [conversationId]: [] }));
      setActiveConversationPersona(null);
    }
  }, [registerActiveRun, removeActiveRun]);

  const addLocalSystemMessage = useCallback((text: string) => {
    const systemMessage: ConversationMessage = {
      id: `local-${Date.now()}`,
      conversationId: activeConversationId || 'local',
      sender: 'agent',
      text,
      createdAt: new Date().toISOString(),
    };
    const conversationId = activeConversationId || 'local';
    updateMessagesForConversation(conversationId, (prev) => [...prev, systemMessage]);
    agentMessageBufferRef.current.set(systemMessage.id, systemMessage.text || '');
  }, [activeConversationId, updateMessagesForConversation]);

  const setLumoVisibility = useCallback((visible: boolean) => {
    setIsLumoVisible(visible);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(LUMO_VISIBILITY_STORAGE_KEY, visible ? 'on' : 'off');
      } catch {
        // The UI state still works when browser storage is unavailable.
      }
    }
  }, []);

  const handlePetDirective = useCallback((directive: Extract<ParsedSlashDirective, { kind: 'pet' }>) => {
    const nextVisible = directive.action === 'on';
    setLumoVisibility(nextVisible);
    addLocalSystemMessage(nextVisible ? 'Lumo is back.' : 'Lumo is hidden until you use /pet on.');
  }, [addLocalSystemMessage, setLumoVisibility]);

  const loadSchedulesForWorkspace = useCallback(async (workspaceId: string | null) => {
    if (!workspaceId) {
      setWorkspaceSchedules([]);
      return;
    }
    setSchedulesLoading(true);
    setSchedulesError('');
    try {
      const schedules = await fetchWorkspaceSchedules(workspaceId);
      setWorkspaceSchedules(schedules);
    } catch (error) {
      console.error('Failed to load schedules', error);
      setSchedulesError(error instanceof Error ? error.message : 'Failed to load schedules');
      setWorkspaceSchedules([]);
    } finally {
      setSchedulesLoading(false);
    }
  }, []);

  const buildScheduleDraft = useCallback((sourceMessage?: ConversationMessage): WorkspaceScheduleDraft | null => {
    if (!selectedWorkspace?.id) {
      return null;
    }
    const conversationId = activeConversationId || null;
    const currentMessages = conversationId ? getConversationMessagesSnapshot(conversationId) : messages;
    const sourceIndex = sourceMessage
      ? currentMessages.findIndex((message) => message.id === sourceMessage.id)
      : currentMessages.length - 1;
    const previousUserMessage = sourceIndex >= 0
      ? [...currentMessages.slice(0, sourceIndex + 1)].reverse().find((message) => message.sender === 'user')
      : [...currentMessages].reverse().find((message) => message.sender === 'user');
    const latestUserMessage = [...currentMessages].reverse().find((message) => message.sender === 'user');
    const promptMessage = sourceMessage?.sender === 'user'
      ? sourceMessage
      : previousUserMessage || latestUserMessage;
    const rawPrompt = String(promptMessage?.text || chatMessage || '')
      .replace(/\n*\[Attachments:\s*([^\]]+)\]\s*$/i, '')
      .trim();
    if (!rawPrompt) {
      return null;
    }
    const directive = parseSlashDirective(rawPrompt);
    const sourceMetadata = sourceMessage?.metadata as ConversationMessageMetadata | undefined;
    const promptMetadata = promptMessage?.metadata as ConversationMessageMetadata | undefined;
    const latestAgentSkill = [...currentMessages]
      .reverse()
      .map((message) => (message.metadata as ConversationMessageMetadata | undefined)?.runPolicy?.skill)
      .find((skill): skill is string => typeof skill === 'string' && skill.trim().length > 0);
    const selectedSkills = Array.from(new Set([
      directive.kind === 'skill' ? directive.skillId : '',
      sourceMetadata?.runPolicy?.skill || '',
      promptMetadata?.runPolicy?.skill || '',
      latestAgentSkill || '',
    ].map((skill) => skill.trim()).filter(Boolean)));
    const contextRefs = Array.from(new Set([
      ...(promptMetadata?.taggedFiles || []),
      ...(sourceMetadata?.taggedFiles || []),
    ]));
    const titleSource = deriveWorkspaceNameFromPrompt(rawPrompt)
      || conversationHistory.find((conversation) => conversation.id === conversationId)?.title
      || 'Workspace task';
    const sourceMessageId = Number(sourceMessage?.id ?? promptMessage?.id);
    const timezone = (() => {
      try {
        return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
      } catch {
        return 'UTC';
      }
    })();

    return {
      name: titleSource.startsWith('Scheduled') ? titleSource : `Scheduled: ${titleSource}`,
      cadence: 'daily',
      cronExpression: '0 9 * * *',
      timezone,
      prompt: rawPrompt,
      persona: normalizePersonaName(activeConversationPersona || selectedPersona || DEFAULT_PERSONA_NAME),
      selectedSkills,
      contextRefs,
      taggedFiles: contextRefs,
      outputMode: 'append_to_conversation',
      notificationMode: 'failure',
      sourceConversationId: conversationId,
      sourceMessageId: Number.isFinite(sourceMessageId) ? sourceMessageId : null,
      targetConversationId: conversationId,
    };
  }, [
    activeConversationId,
    activeConversationPersona,
    chatMessage,
    conversationHistory,
    deriveWorkspaceNameFromPrompt,
    getConversationMessagesSnapshot,
    messages,
    parseSlashDirective,
    selectedPersona,
    selectedWorkspace?.id,
  ]);

  const openScheduleDialog = useCallback((message?: ConversationMessage) => {
    const draft = buildScheduleDraft(message);
    if (!draft) {
      addLocalSystemMessage('Send or select a concrete chat request before scheduling it.');
      return;
    }
    setScheduleDialogState({ draft });
  }, [addLocalSystemMessage, buildScheduleDraft]);

  const openScheduleEditor = useCallback((schedule: WorkspaceSchedule) => {
    setScheduleDialogState({
      schedule,
      draft: {
        name: schedule.name,
        cadence: schedule.cadence,
        cronExpression: schedule.cronExpression,
        timezone: schedule.timezone,
        prompt: schedule.prompt,
        persona: schedule.persona,
        selectedSkills: schedule.selectedSkills,
        contextRefs: schedule.contextRefs,
        taggedFiles: schedule.taggedFiles,
        outputMode: schedule.outputMode,
        notificationMode: schedule.notificationMode,
        sourceConversationId: schedule.sourceConversationId || null,
        sourceMessageId: schedule.sourceMessageId || null,
        targetConversationId: schedule.targetConversationId || null,
      },
    });
  }, []);

  const handleSaveSchedule = useCallback(async (draft: WorkspaceScheduleDraft) => {
    if (!selectedWorkspace?.id || !scheduleDialogState) {
      return;
    }
    setScheduleSaving(true);
    try {
      const saved = scheduleDialogState.schedule
        ? await updateWorkspaceSchedule(selectedWorkspace.id, scheduleDialogState.schedule.id, draft)
        : await createWorkspaceSchedule(selectedWorkspace.id, draft);
      setWorkspaceSchedules((prev) => {
        const existingIndex = prev.findIndex((schedule) => schedule.id === saved.id);
        if (existingIndex === -1) {
          return [saved, ...prev];
        }
        const next = [...prev];
        next[existingIndex] = saved;
        return next;
      });
      setScheduleDialogState(null);
      setIsSchedulesPanelOpen(true);
    } catch (error) {
      console.error('Failed to save schedule', error);
      addLocalSystemMessage(error instanceof Error ? error.message : 'Failed to save schedule.');
      throw error;
    } finally {
      setScheduleSaving(false);
    }
  }, [addLocalSystemMessage, scheduleDialogState, selectedWorkspace?.id]);

  const handleToggleScheduleStatus = useCallback(async (schedule: WorkspaceSchedule) => {
    if (!selectedWorkspace?.id) return;
    const nextStatus = schedule.status === 'active' ? 'paused' : 'active';
    setBusyScheduleId(schedule.id);
    try {
      const updated = await updateWorkspaceSchedule(selectedWorkspace.id, schedule.id, { status: nextStatus });
      setWorkspaceSchedules((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    } catch (error) {
      console.error('Failed to update schedule status', error);
      setSchedulesError(error instanceof Error ? error.message : 'Failed to update schedule');
    } finally {
      setBusyScheduleId(null);
    }
  }, [selectedWorkspace?.id]);

  const handleRunScheduleNow = useCallback(async (schedule: WorkspaceSchedule) => {
    if (!selectedWorkspace?.id) return;
    setBusyScheduleId(schedule.id);
    try {
      const run = await runWorkspaceScheduleNow(selectedWorkspace.id, schedule.id);
      setWorkspaceSchedules((prev) => prev.map((item) => (
        item.id === schedule.id
          ? { ...item, recentRuns: [run, ...(item.recentRuns || [])].slice(0, 5), lastRunAt: run.startedAt || run.createdAt, lastRunStatus: run.status }
          : item
      )));
      await refreshConversationHistory(selectedWorkspace.id);
    } catch (error) {
      console.error('Failed to run schedule', error);
      setSchedulesError(error instanceof Error ? error.message : 'Failed to run schedule');
    } finally {
      setBusyScheduleId(null);
    }
  }, [refreshConversationHistory, selectedWorkspace?.id]);

  const handleDeleteSchedule = useCallback(async (schedule: WorkspaceSchedule) => {
    if (!selectedWorkspace?.id) return;
    const confirmed = window.confirm(`Delete schedule "${schedule.name}"?`);
    if (!confirmed) return;
    setBusyScheduleId(schedule.id);
    try {
      await deleteWorkspaceSchedule(selectedWorkspace.id, schedule.id);
      setWorkspaceSchedules((prev) => prev.filter((item) => item.id !== schedule.id));
    } catch (error) {
      console.error('Failed to delete schedule', error);
      setSchedulesError(error instanceof Error ? error.message : 'Failed to delete schedule');
    } finally {
      setBusyScheduleId(null);
    }
  }, [selectedWorkspace?.id]);

  useEffect(() => {
    void loadSchedulesForWorkspace(
      selectedWorkspace?.visibility === 'team' ? null : selectedWorkspace?.id || null,
    );
  }, [loadSchedulesForWorkspace, selectedWorkspace?.id, selectedWorkspace?.visibility]);

  const ensureConversation = useCallback(async (workspaceOverride?: Workspace | null) => {
    const targetWorkspaceId = workspaceOverride?.id || selectedWorkspace?.id || null;
    if (activeConversationId && (!targetWorkspaceId || targetWorkspaceId === selectedWorkspaceIdRef.current)) {
      return activeConversationId;
    }
    const workspace = workspaceOverride || selectedWorkspace;
    if (!workspace || !selectedPersona) {
      return null;
    }
    try {
      const conversation = await createConversationApi(workspace.id, selectedPersona);
      setActiveConversationId(conversation.id);
      setActiveConversationPersona(normalizePersonaName(conversation.persona));
      setSelectedPersona(normalizePersonaName(conversation.persona));
      setConversationMessages((prev) => ({ ...prev, [conversation.id]: [] }));
      setStreamingForConversation(conversation.id, false);
      await refreshConversationHistory(workspace.id);
      return conversation.id;
    } catch (error) {
      console.error('Failed to create conversation', error);
      return null;
    }
  }, [activeConversationId, selectedWorkspace, selectedPersona, refreshConversationHistory, setStreamingForConversation]);

  const upsertConversationMessage = useCallback(
    (conversationId: string, nextMessage: ConversationMessage) => {
      updateMessagesForConversation(conversationId, (prev) => {
        const next = [...prev];
        const existingIndex = next.findIndex((message) => {
          if (nextMessage.id !== undefined && message.id === nextMessage.id) {
            return true;
          }
          return Boolean(nextMessage.turnId) && message.sender === nextMessage.sender && message.turnId === nextMessage.turnId;
        });
        if (existingIndex >= 0) {
          next[existingIndex] = nextMessage;
          return next;
        }
        return [...next, nextMessage];
      });
    },
    [updateMessagesForConversation],
  );

  const persistUserMessageMetadata = useCallback(
    async (
      conversationId: string,
      message: ConversationMessage,
      metadata: ConversationMessageMetadata,
    ): Promise<ConversationMessage> => {
      const persisted = await appendConversationMessage(conversationId, 'user', message.text, {
        turnId: message.turnId,
        replaceExisting: true,
        metadata,
      });
      const normalized = mergeMessageMetadata(persisted);
      upsertConversationMessage(conversationId, normalized);
      return normalized;
    },
    [upsertConversationMessage],
  );

  useEffect(() => {
    const loadConversations = async () => {
      if (!selectedWorkspace) {
        setConversationHistory([]);
        setActiveConversationId(null);
        agentMessageBufferRef.current.clear();
        setConversationMessages({});
        setConversationStreaming({});
        lastUserMessageMapRef.current = {};
        setActiveConversationPersona(null);
        return;
      }
      const conversations = await refreshConversationHistory(selectedWorkspace.id);
      if (conversations.length) {
        const requestedConversationId = new URLSearchParams(window.location.search).get('conversationId');
        const firstConversation = conversations.find((item) => item.id === requestedConversationId) || conversations[0];
        setActiveConversationId(firstConversation.id);
        await loadConversationMessages(firstConversation.id);
      } else {
        setActiveConversationId(null);
        setActiveConversationPersona(null);
      }
    };

    loadConversations();
  }, [selectedWorkspace, refreshConversationHistory, loadConversationMessages, cancelAllStreams]);

  const refreshWorkspaceList = useCallback(async () => {
    const fetchedWorkspaces = await getWorkspaces();
    const hydrated = (fetchedWorkspaces || []).map(
      (workspace: Omit<Workspace, 'lastUsed'>) => hydrateWorkspace(workspace),
    );
    setWorkspaces(hydrated);
    setSelectedWorkspace((current) => {
      if (!current) return current;
      return hydrated.find((workspace: Workspace) => workspace.id === current.id) || current;
    });
    return hydrated as Workspace[];
  }, []);

  useEffect(() => {
    void refreshWorkspaceList();
  }, [refreshWorkspaceList]);

  useEffect(() => {
    if (!selectedWorkspace) {
      setWorkspaceNameDraft('');
      setIsWorkspaceRenameActive(false);
      return;
    }
    setWorkspaceNameDraft(selectedWorkspace.name);
  }, [markPrivateWorkspaceChanged, selectedWorkspace]);

  useEffect(() => {
    if (isWorkspaceRenameActive && workspaceNameInputRef.current) {
      workspaceNameInputRef.current.focus();
      workspaceNameInputRef.current.select();
    }
  }, [isWorkspaceRenameActive]);

  const commitWorkspaceRename = useCallback(async () => {
    if (!selectedWorkspace || !selectedWorkspace.canEdit || workspaceRenameBusy) {
      return;
    }

    const nextName = workspaceNameDraft.trim();
    if (!nextName || nextName === selectedWorkspace.name) {
      setWorkspaceNameDraft(selectedWorkspace.name);
      setIsWorkspaceRenameActive(false);
      return;
    }

    setWorkspaceRenameBusy(true);
    try {
      const renamedWorkspace = hydrateWorkspace(await renameWorkspace(selectedWorkspace.id, nextName));
      setWorkspaces((prev) => prev.map((workspace) => (
        workspace.id === renamedWorkspace.id ? { ...workspace, ...renamedWorkspace } : workspace
      )));
      setSelectedWorkspace((prev) => (
        prev && prev.id === renamedWorkspace.id ? { ...prev, ...renamedWorkspace } : prev
      ));
      setWorkspaceNameDraft(renamedWorkspace.name);
    } catch (error) {
      console.error('Failed to rename workspace:', error);
      setWorkspaceNameDraft(selectedWorkspace.name);
    } finally {
      setWorkspaceRenameBusy(false);
      setIsWorkspaceRenameActive(false);
    }
  }, [selectedWorkspace, workspaceNameDraft, workspaceRenameBusy]);

  const cancelWorkspaceRename = useCallback(() => {
    setWorkspaceNameDraft(selectedWorkspace?.name || '');
    setIsWorkspaceRenameActive(false);
  }, [selectedWorkspace]);

  const handleSelectWorkspace = useCallback((workspace: Workspace) => {
    if (calendarAgentRef.current) setChatMessage('');
    calendarAgentRef.current = undefined;
    calendarAgentSourceRef.current = undefined;
    explicitWorkspaceOpenSequenceRef.current += 1;
    setExplicitWorkspaceOpen({
      workspaceId: workspace.id,
      sequence: explicitWorkspaceOpenSequenceRef.current,
    });
    setIsWorkspaceRenameActive(false);
    setIsEditMode(false);
    setWorkspaceNameDraft(workspace.name);
    if (selectedWorkspaceIdRef.current !== workspace.id || publishedVersionView) {
      resetWorkspaceArtifactState();
    } else {
      // Reopening the current workspace exits any historical snapshot view.
      setPublishedVersionView(null);
    }
    setSelectedWorkspace(workspace);
    setIsLandingPageVisible(false);
    if (workspace.visibility === 'team') {
      setIsAgentPaneVisible(true);
      setMobileSurface('canvas');
    }
  }, [publishedVersionView, resetWorkspaceArtifactState]);

  // Release B (F7): return from a private working copy to its origin Shared
  // workspace + thread/proposal. Uses deterministic host state (no event-timing
  // race): switch to the origin workspace, deep-link the origin thread, and open
  // the proposal directly via dialog state. The origin is cleared ONLY after a
  // successful switch; if the origin workspace is not in the current list we
  // surface a recoverable error instead of silently losing it.
  const handleReturnFromPrivateWork = useCallback(() => {
    if (!privateWorkOrigin) return;
    const origin = workspaces.find((w) => w.id === privateWorkOrigin.originWorkspaceId);
    if (!origin) {
      setDraftSyncError('');
      setBannerReturnError('The original workspace is not loaded. Refresh your workspaces and try Return again.');
      void refreshWorkspaceList?.();
      return;
    }
    handleSelectWorkspace(origin);
    // Deep-link the origin thread (team channel) so the conversation opens, and
    // open the proposal's discussion + author submit panel via dialog state.
    navigate(
      `${notificationLocation.pathname}?workspaceId=${origin.id}&channel=team&threadId=${privateWorkOrigin.threadId}`,
      { replace: false },
    );
    setCollaborationObjectId(privateWorkOrigin.proposalId);
    setCollaborationWorkspace(origin);
    setBannerReturnError('');
    clearPrivateWorkOrigin(privateWorkOrigin.privateWorkspaceId);
  }, [privateWorkOrigin, workspaces, handleSelectWorkspace, navigate, notificationLocation.pathname, refreshWorkspaceList]);

  // Shared private-work return banner, rendered in BOTH desktop and mobile
  // canvas hosts (F7). Visible whenever the current workspace is a private copy
  // the user entered from a Shared thread, even with no file open.
  const privateWorkBanner = privateWorkOrigin ? (
    <div
      role="status"
      data-testid="private-work-return-banner"
      className={`flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2 text-xs ${isDarkMode ? 'border-amber-400/30 bg-amber-400/10 text-amber-200' : 'border-amber-200 bg-amber-50 text-amber-800'}`}
    >
      <span className="min-w-0 truncate">
        Working privately for thread “{privateWorkOrigin.threadTitle}”. Return to submit the selected changes.
        {bannerReturnError ? ` — ${bannerReturnError}` : ''}
      </span>
      <button
        type="button"
        data-testid="private-work-return-button"
        onClick={handleReturnFromPrivateWork}
        className="shrink-0 rounded-lg border border-current px-2 py-1 font-semibold"
      >
        Return to thread
      </button>
    </div>
  ) : null;

  useEffect(() => {
    const query = new URLSearchParams(notificationLocation.search);
    const notificationId = query.get('notificationId');
    const workspaceId = query.get('workspaceId');
    if (!notificationId || handledNotification.current === notificationLocation.key) return;
    const workspace = workspaces.find((item) => item.id === workspaceId);
    if (!workspace) return;
    handledNotification.current = notificationLocation.key;
    handleSelectWorkspace(workspace);
    setIsAgentPaneVisible(true);
    setMobileSurface(query.get('annotationId') ? 'canvas' : 'chat');
    const conversationId = query.get('conversationId');
    if (conversationId && selectedWorkspaceIdRef.current === workspaceId) {
      setActiveConversationId(conversationId);
      void loadConversationMessages(conversationId);
    }
  }, [notificationLocation.key, notificationLocation.search, workspaces, handleSelectWorkspace, loadConversationMessages]);

  useEffect(() => {
    const query = new URLSearchParams(notificationLocation.search);
    if (!query.get('annotationId') || query.get('workspaceId') !== selectedWorkspace?.id || handledAnnotationFile.current === notificationLocation.key) return;
    const target = files.find(file => file.name === query.get('filePath'));
    if (target) {
      handledAnnotationFile.current = notificationLocation.key;
      setSelectedFile(target);
      setIsEditMode(shouldForceEditMode(target.name));
      setMobileSurface('canvas');
    }
  }, [notificationLocation.key, notificationLocation.search, selectedWorkspace?.id, files]);

  const contextLinkOpened = useRef('');
  useEffect(() => {
    const query = new URLSearchParams(notificationLocation.search);
    const workspaceId = query.get('workspaceId'), fileId = query.get('fileId');
    if (!workspaceId || !fileId || contextLinkOpened.current === notificationLocation.key) return;
    const workspace = workspaces.find(item => item.id === workspaceId);
    if (!workspace) return;
    if (selectedWorkspace?.id !== workspaceId) { handleSelectWorkspace(workspace); return; }
    const file = files.find(item => String(item.id) === fileId);
    if (!file) return;
    contextLinkOpened.current = notificationLocation.key;
    setSelectedFile(file); setIsCalendarCanvas(false); setIsEditMode(false); setIsLandingPageVisible(false); setMobileSurface('canvas');
  }, [notificationLocation.key, notificationLocation.search, workspaces, selectedWorkspace?.id, files, handleSelectWorkspace]);

  /**
   * Sync the Shared Working version into `My draft`. When overlapping changes exist the backend
   * returns review_needed with the conflict list, which opens `Resolve changes` in the contributor's draft
   * (spec section 9.3) rather than in the publisher's proposal view.
   */
  const runDraftSync = useCallback(async (
    workspace: Workspace,
    resolutions: Record<string, 'private' | 'team'> = {},
  ) => {
    const isResolving = Object.keys(resolutions).length > 0;
    setSyncingDraftWorkspaceId(workspace.id);
    setDraftSyncError('');
    try {
      const result = await syncWorkspaceWithTeam(workspace.id, resolutions);
      if (result.status === 'review_needed') {
        setDraftSyncWorkspace({ ...workspace, publicationStatus: 'review_needed' });
        setDraftSyncConflicts(result.conflicts || []);
        if (!(result.conflicts || []).length) {
          addLocalSystemMessage(
            `${workspace.name} needs a manual review because its exact Shared Working base is unavailable.`,
          );
        }
        return;
      }
      if (result.status === 'detached') {
        setDraftSyncConflicts([]);
        setDraftSyncWorkspace(null);
        await refreshWorkspaceList();
        addLocalSystemMessage(`${workspace.name} is detached. Reconnect it before syncing.`);
        return;
      }
      setDraftSyncConflicts([]);
      setDraftSyncWorkspace(null);
      // Refreshing the list re-selects the open workspace, which reloads its files.
      await refreshWorkspaceList();
      addLocalSystemMessage(result?.status === 'up_to_date'
        ? `${workspace.name} already matches the Shared Working version.`
        : `Synced the latest Shared Working version into ${workspace.name}.`);
    } catch (error) {
      const conflicts = error instanceof WorkspaceApiError
        ? extractSyncConflicts(error.details) as PublicationConflict[]
        : [];
      if (conflicts.length) {
        setDraftSyncWorkspace(workspace);
        setDraftSyncConflicts(conflicts);
        return;
      }
      const message = error instanceof Error
        ? error.message
        : 'Failed to sync the latest Shared changes.';
      if (isResolving) {
        setDraftSyncError(message);
      } else {
        addLocalSystemMessage(message);
      }
    } finally {
      setSyncingDraftWorkspaceId(null);
    }
  }, [addLocalSystemMessage, refreshWorkspaceList]);

  const handleSyncDraftWorkspace = useCallback((workspace: Workspace) => {
    void runDraftSync(workspace);
  }, [runDraftSync]);

  const runDraftAutoSync = useCallback(async (workspace: Workspace) => {
    if (autoSyncInFlightRef.current.has(workspace.id)) return;
    autoSyncInFlightRef.current.add(workspace.id);
    setSyncingDraftWorkspaceId(workspace.id);
    setDraftSyncError('');
    try {
      const result = await autoSyncWorkspaceWithTeam(workspace.id);
      if (result.status === 'review_needed') {
        const reviewWorkspace = { ...workspace, publicationStatus: 'review_needed' as const };
        setDraftSyncWorkspace(reviewWorkspace);
        setDraftSyncConflicts(result.conflicts || []);
        return;
      }
      setDraftSyncConflicts([]);
      setDraftSyncWorkspace(null);
      await refreshWorkspaceList();
    } catch (error) {
      const conflicts = error instanceof WorkspaceApiError
        ? extractSyncConflicts(error.details) as PublicationConflict[]
        : [];
      if (conflicts.length) {
        const markReviewNeeded = (candidate: Workspace): Workspace => candidate.id === workspace.id
          ? { ...candidate, publicationStatus: 'review_needed' }
          : candidate;
        setWorkspaces((current) => current.map(markReviewNeeded));
        setSelectedWorkspace((current) => current ? markReviewNeeded(current) : current);
        setDraftSyncWorkspace({ ...workspace, publicationStatus: 'review_needed' });
        setDraftSyncConflicts(conflicts);
        addLocalSystemMessage(
          `${workspace.name} has overlapping Shared changes. Review the conflicts before syncing.`,
        );
        return;
      }
      addLocalSystemMessage(
        error instanceof Error ? error.message : 'Failed to sync Shared workspace updates.',
      );
    } finally {
      autoSyncInFlightRef.current.delete(workspace.id);
      setSyncingDraftWorkspaceId((current) => current === workspace.id ? null : current);
    }
  }, [addLocalSystemMessage, refreshWorkspaceList]);

  useEffect(() => {
    if (!explicitWorkspaceOpen) return;
    const request = explicitWorkspaceOpen;
    setExplicitWorkspaceOpen(null);
    if (!selectedWorkspace || selectedWorkspace.id !== request.workspaceId) return;
    if (!isLinkedDraftAutoSyncEligible(selectedWorkspace, workspaces)) return;
    void runDraftAutoSync(selectedWorkspace);
  }, [explicitWorkspaceOpen, runDraftAutoSync, selectedWorkspace, workspaces]);

  /**
   * `Review changes` is the primary action for a draft holding private changes (spec section 8.3).
   * It is reachable from the sidebar row and its action menu without first opening the draft.
   */
  const handleReviewDraftChanges = useCallback((workspace: Workspace) => {
    setReviewChangesWorkspace(workspace);
  }, []);

  /**
   * Stale submissions are resolved by syncing inside `My draft` (spec sections 2.7 and 9.4), so the
   * stale banner in `Review changes` drives the same sync flow — including the 409 conflict hand-off.
   */
  const handleSyncDraftFromReviewChanges = useCallback(async () => {
    if (!reviewChangesWorkspace) return;
    await runDraftSync(reviewChangesWorkspace);
  }, [reviewChangesWorkspace, runDraftSync]);

  const handleViewPublishedVersion = useCallback((
    workspace: Workspace,
    version: PublishedWorkspaceVersion,
  ) => {
    setHistoryWorkspaceTarget(null);
    if (selectedWorkspace?.id !== workspace.id) {
      handleSelectWorkspace(workspace);
    }
    resetWorkspaceArtifactState();
    setPublishedVersionView({
      workspaceId: workspace.id,
      versionId: version.id,
      versionNumber: version.versionNumber,
      note: version.note,
      createdAt: version.createdAt,
      isCurrent: version.isCurrent,
    });
  }, [handleSelectWorkspace, resetWorkspaceArtifactState, selectedWorkspace?.id]);

  const handleExitPublishedVersion = useCallback(() => {
    resetWorkspaceArtifactState();
  }, [resetWorkspaceArtifactState]);

  const handleOpenPrivateWorkingCopy = useCallback(async () => {
    if (!selectedWorkspace || selectedWorkspace.visibility !== 'team') {
      return;
    }
    try {
      const created = hydrateWorkspace(await createPrivateWorkspaceCopy(selectedWorkspace.id));
      const refreshed = await refreshWorkspaceList();
      const privateCopy = refreshed.find((workspace) => workspace.id === created.id) || created;
      handleSelectWorkspace(privateCopy);
    } catch (error) {
      console.error('Failed to open private working copy', error);
      addLocalSystemMessage(error instanceof Error ? error.message : 'Failed to open private working copy.');
    }
  }, [addLocalSystemMessage, handleSelectWorkspace, refreshWorkspaceList, selectedWorkspace]);

  // Spec section 20, point 4: "Automatically provision My draft on first private action,
  // not on first Shared-workspace open." The previous auto-provision on workspace selection
  // (gated on editingPolicy === 'review') is intentionally removed.

  useEffect(() => {
    if (!selectedWorkspace) return;
    if (publishedVersionView && publishedVersionView.workspaceId === selectedWorkspace.id) {
      // Published versions are immutable snapshots, so the listing comes from the version
      // manifest instead of the mutable Working-version file table.
      let cancelled = false;
      void (async () => {
        try {
          const snapshot = await getPublishedVersionSnapshot(
            selectedWorkspace.id,
            publishedVersionView.versionId,
          );
          if (cancelled) return;
          setFolderPaths(snapshot.folders);
          setFiles(snapshot.files.map((file) => ({
            id: file.id,
            name: file.name,
            path: file.path,
            workspaceId: file.workspaceId,
            storageType: file.storageType,
            mimeType: file.mimeType,
            // Preserve the EXACT immutable file-version UUID for this published
            // file so an annotation pins the version actually viewed (F8,
            // round34/37). NEVER fall back to publishedVersionId — that is the
            // whole-publication UUID, not a file_versions UUID. When the
            // snapshot omits fileVersionId (legacy), leave it null so the
            // annotation UI honestly disables exact-version pinning rather than
            // pinning a wrong id or silently letting the backend choose Working.
            currentVersionId: file.fileVersionId ?? null,
          })));
          setWorkspaceKnowledge([]);
        } catch (error) {
          if (cancelled) return;
          console.error('Failed to load published version files', error);
          setFiles([]);
          setFolderPaths([]);
        }
      })();
      return () => {
        cancelled = true;
      };
    }
    loadFilesForWorkspace(selectedWorkspace.id, {
      includePrivateData: selectedWorkspace.visibility !== 'team',
    });
  }, [selectedWorkspace, publishedVersionView, loadFilesForWorkspace]);
  const handleRefreshFiles = () => {
    if (!selectedWorkspace) return;
    if (isPublishedMode) {
      // Re-selecting the same immutable snapshot is a no-op; refresh the Working version instead.
      handleExitPublishedVersion();
      return;
    }
    loadFilesForWorkspace(selectedWorkspace.id);
  };

  const openPlanApprovalEditor = useCallback((
    pendingInterrupt?: ConversationMessageMetadata['pendingInterrupt'],
  ) => {
    if (!selectedWorkspace) {
      return;
    }
    const actionRequests = Array.isArray(pendingInterrupt?.actionRequests) ? pendingInterrupt.actionRequests : [];
    const review = buildApprovalReview(pendingInterrupt, actionRequests[0]);
    const targetPath = normalizeWorkspaceRelativePath(review?.planFilePath || DEFAULT_PLAN_FILE_PATH) || DEFAULT_PLAN_FILE_PATH;
    const existingFile = files.find((file) => normalizeWorkspaceRelativePath(file.name || file.path) === targetPath);
    setIsAgentPaneVisible(true);
    setIsFilePaneVisible(true);
    setCanvasZoom(1);
    setIsEditMode(true);

    if (existingFile) {
      setSelectedFile(existingFile);
      setSelectedFileDetails(null);
      setFileContent('');
      return;
    }

    const draftContent = buildApprovalDraftContent(review);
    const draftFile: WorkspaceFile = {
      id: `draft:${targetPath}`,
      name: targetPath,
      path: targetPath,
      workspaceId: selectedWorkspace.id,
      storageType: 'local',
      mimeType: 'text/markdown',
      content: draftContent,
    };
    setFiles((prev) => {
      if (prev.some((file) => String(file.id) === draftFile.id)) {
        return prev;
      }
      return [draftFile, ...prev];
    });
    setSelectedFile(draftFile);
    setSelectedFileDetails(draftFile);
    setFileContent(draftContent);
    lastAutoSavedContentRef.current = draftContent;
  }, [files, selectedWorkspace]);

  const fetchFileContent = useCallback(async () => {
    const requestId = fileContentRequestIdRef.current + 1;
    fileContentRequestIdRef.current = requestId;
    const isCurrentRequest = () => fileContentRequestIdRef.current === requestId;

    if (selectedDashboardPath) {
      setFileContent('');
      setSelectedFileDetails(null);
      lastAutoSavedContentRef.current = '';
      return;
    }
    if (selectedFile && selectedWorkspace) {
      if (isPublishedMode && publishedVersionView && isPublishedVersionFileId(selectedFile.id)) {
        try {
          const published = await getPublishedVersionFileContent(
            publishedVersionView.workspaceId,
            publishedVersionView.versionId,
            selectedFile.path || selectedFile.name,
          );
          if (!isCurrentRequest()) return;
          setSelectedFileDetails({ ...selectedFile, ...published });
          setFileContent(published.content || '');
          lastAutoSavedContentRef.current = published.content || '';
        } catch (error) {
          if (!isCurrentRequest()) return;
          console.error('Failed to fetch published version file content:', error);
          setFileContent('Failed to load the locked version of this file.');
          setSelectedFileDetails(null);
        }
        return;
      }
      if (selectedFile.sourceProvider === 'meeting' && selectedFile.sourceExternalId) {
        setSelectedFileDetails(selectedFile);
        setFileContent('');
        lastAutoSavedContentRef.current = '';
        return;
      }
      if (isDraftWorkspaceFile(selectedFile)) {
        if (!isCurrentRequest()) return;
        const draftContent = selectedFile.content || '';
        setSelectedFileDetails(selectedFile);
        setFileContent(draftContent);
        lastAutoSavedContentRef.current = draftContent;
        return;
      }
      try {
        const fileWithContent = await getFileContent(selectedWorkspace.id, selectedFile.id);
        if (!isCurrentRequest()) return;
        const hydratedFile = { ...selectedFile, ...fileWithContent };
        setSelectedFileDetails(hydratedFile);
        const content = hydratedFile.content || '';
        setFileContent(content);
        lastAutoSavedContentRef.current = content;
      } catch (error) {
        if (!isCurrentRequest()) return;
        console.error('Failed to fetch file content:', error);
        setFileContent('Failed to load file content.');
        setSelectedFileDetails(null);
      }
    } else {
      if (!isCurrentRequest()) return;
      setFileContent('');
      setSelectedFileDetails(null);
      lastAutoSavedContentRef.current = '';
    }
  }, [selectedDashboardPath, selectedFile, selectedWorkspace, isPublishedMode, publishedVersionView]);

  useEffect(() => {
    void fetchFileContent();
  }, [fetchFileContent]);

  useEffect(() => {
    if (!selectedWorkspace || !selectedDashboardPath) {
      return;
    }
    const dashboardPath = resolveDashboardPackagePath(files, selectedDashboardPath);
    if (dashboardPath && dashboardPath !== selectedDashboardPath) {
      setSelectedDashboardPath(dashboardPath);
    }
  }, [files, selectedDashboardPath, selectedWorkspace]);

  useEffect(() => {
    setDashboardArtifactsByPath({});
    setSelectedDashboardPath(null);
  }, [selectedWorkspace?.id]);

  useEffect(() => {
    if (selectedFile) {
      setSelectedDashboardPath(null);
    }
  }, [selectedFile]);

  useEffect(() => {
    if (!selectedFile || !String(selectedFile.id).startsWith('draft:')) {
      return;
    }
    const selectedPath = normalizeWorkspaceRelativePath(selectedFile.path || selectedFile.name);
    if (!selectedPath) {
      return;
    }
    const persistedFile = files.find(
      (file) =>
        !String(file.id).startsWith('draft:') &&
        normalizeWorkspaceRelativePath(file.path || file.name) === selectedPath,
    );
    if (!persistedFile) {
      return;
    }
    setSelectedFile(persistedFile);
    setSelectedFileDetails(null);
  }, [files, selectedFile]);

  useEffect(() => {
    setNativeDocxState({ dirty: false, saving: false, error: null });
  }, [selectedWorkspace?.id, selectedFile?.id]);

  useEffect(() => {
    const name = selectedFile?.name ?? '';
    if (isBinaryOfficeDocument(name, selectedFile?.mimeType)) {
      setIsEditMode(false);
    }
  }, [selectedFile?.id, selectedFile?.name, selectedFile?.mimeType]);

  const handleCreateWorkspace = async (options?: { stayOnLanding?: boolean; rename?: boolean; name?: string }): Promise<Workspace | null> => {
    try {
      const newWorkspace = {
        ...hydrateWorkspace(await createWorkspace(options?.name)),
        canEdit: true,
        role: 'owner' as const,
      };
      setWorkspaces((prev) => [newWorkspace, ...prev]);
      resetWorkspaceArtifactState();
      setSelectedWorkspace(newWorkspace);
      setWorkspaceSearchQuery('');
      setWorkspaceNameDraft(newWorkspace.name);
      setIsWorkspaceRenameActive(options?.rename ?? true);
      setIsLandingPageVisible(options?.stayOnLanding ?? false);
      return newWorkspace;
    } catch (error) {
      console.error('Failed to create workspace:', error);
      return null;
    }
  };

  const handleCreateLandingWorkspace = async () => {
    setIsLandingWorkspacePickerOpen(false);
    setLandingWorkspaceQuery('');
    await handleCreateWorkspace({
      stayOnLanding: true,
      rename: false,
      name: deriveWorkspaceNameFromPrompt(),
    });
  };

  const handleSelectConversationFromHistory = async (conversationId: string) => {
    calendarAgentRef.current = undefined;
    calendarAgentSourceRef.current = undefined;
    setActiveConversationId(conversationId);
    await loadConversationMessages(conversationId);
    setChatMessage('');
    closeMention();
  };

  const handleDeleteConversation = useCallback(
    async (conversationId: string) => {
      try {
        await deleteConversationApi(conversationId);
        cancelStreamForConversation(conversationId);
        setConversationMessages((prev) => {
          const next = { ...prev };
          delete next[conversationId];
          return next;
        });
        setConversationStreaming((prev) => {
          const next = { ...prev };
          delete next[conversationId];
          return next;
        });
        const existingMessages = conversationMessagesRef.current[conversationId] || [];
        existingMessages.forEach((message) => agentMessageBufferRef.current.delete(message.id));
        delete lastUserMessageMapRef.current[conversationId];
        Object.values(activeRunsRef.current).forEach((run) => {
          if (run.conversationId === conversationId) {
            removeActiveRun(run.runId);
          }
        });
        setConversationHistory((prev) => prev.filter((conversation) => conversation.id !== conversationId));
        if (activeConversationId === conversationId) {
          setActiveConversationId(null);
          setConversationMessages((prev) => ({ ...prev, [conversationId]: [] }));
          setActiveConversationPersona(null);
        }
      } catch (error) {
        console.error('Failed to delete conversation', error);
      }
    },
    [activeConversationId, cancelStreamForConversation, removeActiveRun],
  );

  const updateToolEvents = useCallback((
    conversationId: string,
    index: number,
    updater: (events: ToolEvent[]) => ToolEvent[],
  ) => {
    updateMessagesForConversation(conversationId, (prev) => {
      const updated = [...prev];
      const target = updated[index];
      if (!target) {
        return updated;
      }
      const existing = target.toolEvents || [];
      updated[index] = {
        ...target,
        toolEvents: updater(existing),
      };
      return updated;
    });
  }, [updateMessagesForConversation]);

  const updateMessageMetadataAtIndex = useCallback((
    conversationId: string,
    index: number,
    updater: (metadata: ConversationMessageMetadata) => ConversationMessageMetadata,
  ) => {
    updateMessagesForConversation(conversationId, (prev) => {
      const updated = [...prev];
      const target = updated[index];
      if (!target) {
        return updated;
      }
      const current = (target.metadata as ConversationMessageMetadata | null | undefined) || {};
      const nextMetadata = updater({ ...current });
      updated[index] = {
        ...target,
        metadata: nextMetadata,
      };
      return updated;
    });
  }, [updateMessagesForConversation]);

  const createToolEvent = (name: string, status: ToolEvent['status'] = 'running'): ToolEvent => ({
    id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
    name,
    status,
    startedAt: new Date().toISOString(),
  });

  const appendAgentThought = useCallback((conversationId: string, index: number, chunk: string) => {
    if (!chunk || index < 0) {
      return;
    }
    updateMessagesForConversation(conversationId, (prevMessages) => {
      const updated = [...prevMessages];
      const target = updated[index];
      if (!target) {
        return updated;
      }
      updated[index] = {
        ...target,
        thinkingText: `${target.thinkingText || ''}${chunk}`,
      };
      return updated;
    });
  }, [updateMessagesForConversation]);

  const truncateToolOutput = (text: string, maxLength = 200) => {
    if (text.length <= maxLength) {
      return text;
    }
    return `${text.slice(0, maxLength)}…`;
  };

  const mergeToolFiles = (
    ...groups: Array<ToolOutputFile[] | undefined>
  ): ToolOutputFile[] | undefined => {
    const byPath = new Map<string, ToolOutputFile>();
    for (const group of groups) {
      for (const file of group || []) {
        const path = file.path?.trim();
        if (!path) {
          continue;
        }
        byPath.set(path, { ...byPath.get(path), ...file, path });
      }
    }
    return byPath.size ? [...byPath.values()] : undefined;
  };

  const appendToolStart = useCallback((conversationId: string, index: number, chunk: AgentStreamChunk & { type: 'tool_start' }) => {
    const label = chunk.name || chunk.content || 'tool';
    const relatedFiles = mergeToolFiles(extractToolPathFiles(chunk.content));
    updateToolEvents(conversationId, index, (events) => [
      ...events,
      {
        ...createToolEvent(label),
        relatedFiles,
      },
    ]);
  }, [updateToolEvents]);

  const appendToolEnd = useCallback((
    conversationId: string,
    index: number,
    chunk: (AgentStreamChunk & { type: 'tool_end' | 'tool_error' }),
    status: ToolEvent['status'] = 'completed',
  ) => {
    const label = chunk.name || 'tool';
    const raw = chunk.content?.trim();
    const translated = raw ? translateToolChunkForStorage(raw, label, 200) : undefined;
    const summary =
      translated
      ?? (raw ? truncateToolOutput(raw) : '');
    const outputFiles = 'outputFiles' in chunk ? chunk.outputFiles : undefined;
    const relatedFiles = mergeToolFiles(extractToolPathFiles(raw), outputFiles);
    updateToolEvents(conversationId, index, (events) => {
      if (!events.length) {
        return [
          {
            ...createToolEvent(label, status),
            finishedAt: new Date().toISOString(),
            summary,
            outputFiles,
            relatedFiles,
          },
        ];
      }
      const next = [...events];
      const lastRunningOffset = [...next].reverse().findIndex((event) => event.status === 'running');
      if (lastRunningOffset === -1) {
        next.push({
          ...createToolEvent(label, status),
          finishedAt: new Date().toISOString(),
          summary,
          outputFiles,
          relatedFiles,
        });
        return next;
      }
      const targetIndex = next.length - 1 - lastRunningOffset;
      next[targetIndex] = {
        ...next[targetIndex],
        status,
        finishedAt: new Date().toISOString(),
        summary: summary || next[targetIndex].summary,
        outputFiles: mergeToolFiles(next[targetIndex].outputFiles, outputFiles),
        relatedFiles: mergeToolFiles(next[targetIndex].relatedFiles, relatedFiles),
      };
      return next;
    });
  }, [updateToolEvents]);

  const combineBufferedAgentText = useCallback(
    (conversationId: string, existingText: string, nextChunk: string): string => {
      if (!nextChunk) {
        return existingText;
      }
      let sanitizedChunk = nextChunk;
      const userPrompt = (lastUserMessageMapRef.current[conversationId] || '').trim();
      if (!existingText && userPrompt) {
        const chunkNoLeading = sanitizedChunk.replace(/^\s+/, '');
        if (chunkNoLeading.startsWith(userPrompt)) {
          const remainder = chunkNoLeading.slice(userPrompt.length).replace(/^\s+/, '');
          if (!remainder) {
            return existingText;
          }
          sanitizedChunk = remainder;
        }
      }
      if (!existingText) {
        return sanitizedChunk;
      }
      // The agent can emit deltas followed by a cumulative final snapshot.
      // Merge that snapshot instead of displaying/persisting the answer twice.
      if (sanitizedChunk === existingText) {
        return existingText;
      }
      if (sanitizedChunk.startsWith(existingText)) {
        return sanitizedChunk;
      }
      return `${existingText}${sanitizedChunk}`;
    },
    [],
  );

  const flushBufferedAgentChunks = useCallback(() => {
    if (!agentChunkBufferRef.current.size) {
      return;
    }
    const pending = agentChunkBufferRef.current;
    agentChunkBufferRef.current = new Map();
    pending.forEach((messageChunks, conversationId) => {
      updateMessagesForConversation(conversationId, (prevMessages) => {
        if (!messageChunks.size || !prevMessages.length) {
          return prevMessages;
        }
        const updated = [...prevMessages];
        messageChunks.forEach((chunkText, index) => {
          if (!chunkText || index < 0) {
            return;
          }
          const target = updated[index];
          if (!target) {
            return;
          }
          const combinedText = combineBufferedAgentText(conversationId, target.text || '', chunkText);
          if (combinedText === (target.text || '')) {
            return;
          }
          const updatedMessage: ConversationMessage = {
            ...target,
            text: combinedText,
          };
          updated[index] = updatedMessage;
          if (
            updatedMessage.sender === 'agent' &&
            updatedMessage.id !== undefined &&
            updatedMessage.id !== null
          ) {
            agentMessageBufferRef.current.set(updatedMessage.id, combinedText);
          }
        });
        return updated;
      });
    });
  }, [combineBufferedAgentText, updateMessagesForConversation]);

  const ensureAgentPlaceholder = useCallback(
    (conversationId: string, placeholderId: ConversationMessage['id'], turnId: string, resetText = false) => {
      if (!conversationId) {
        return -1;
      }
      const inferredRunId =
        typeof placeholderId === 'string' && placeholderId.startsWith('agent-')
          ? placeholderId.slice('agent-'.length)
          : undefined;
      const snapshot = conversationMessagesRef.current[conversationId] || [];
      const existingSnapshotIndex = snapshot.findIndex((message) => message.id === placeholderId);
      const targetIndex = existingSnapshotIndex !== -1 ? existingSnapshotIndex : snapshot.length;
      updateMessagesForConversation(conversationId, (prevMessages) => {
        const existingIndex = prevMessages.findIndex((message) => message.id === placeholderId);
        if (existingIndex !== -1) {
          const existing = prevMessages[existingIndex];
          const existingMetadata = (existing?.metadata as ConversationMessageMetadata | undefined) || undefined;
          const metadata =
            inferredRunId && (!existingMetadata?.runId || !existingMetadata?.status)
              ? {
                ...(existingMetadata || {}),
                runId: existingMetadata?.runId || inferredRunId,
                status: existingMetadata?.status || 'running',
              }
              : existingMetadata;
          if (resetText && existing) {
            const resetMessage: ConversationMessage = { ...existing, text: '', metadata };
            agentMessageBufferRef.current.set(placeholderId, '');
            const next = [...prevMessages];
            next[existingIndex] = resetMessage;
            return next;
          }
          if (metadata && metadata !== existingMetadata) {
            const next = [...prevMessages];
            next[existingIndex] = {
              ...existing,
              metadata,
            };
            return next;
          }
          return prevMessages;
        }
        const placeholderMetadata = inferredRunId
          ? ({
            runId: inferredRunId,
            status: 'running',
          } as ConversationMessageMetadata)
          : undefined;
        const placeholder: ConversationMessage = {
          id: placeholderId,
          conversationId,
          sender: 'agent',
          text: '',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          turnId,
          metadata: placeholderMetadata,
        };
        return [...prevMessages, placeholder];
      });
      return targetIndex;
    },
    [updateMessagesForConversation],
  );

  const findAgentMessageForRun = useCallback(
    (conversationId: string, placeholderId: ConversationMessage['id'], turnId: string) => {
      const messages = conversationMessagesRef.current[conversationId] || [];
      const byId = messages.find((message) => message.id === placeholderId);
      if (byId) return byId;
      return messages.find((message) => message.turnId === turnId && message.sender === 'agent') || null;
    },
    [],
  );

  const findAgentMessageIndexForRun = useCallback(
    (
      conversationId: string,
      placeholderId: ConversationMessage['id'],
      turnId: string,
      runId?: string,
    ) => {
      const messages = conversationMessagesRef.current[conversationId] || [];
      if (runId) {
        const byRunId = messages.findIndex((message) => (
          message.sender === 'agent' && message.metadata?.runId === runId
        ));
        if (byRunId !== -1) {
          return byRunId;
        }
      }
      const byId = messages.findIndex((message) => message.id === placeholderId);
      if (byId !== -1) {
        return byId;
      }
      return messages.findIndex((message) => message.sender === 'agent' && message.turnId === turnId);
    },
    [],
  );

  const isAgentMessageEmpty = useCallback((message?: ConversationMessage | null) => {
    if (!message || message.sender !== 'agent') {
      return true;
    }
    const metadata = (message.metadata as ConversationMessageMetadata | undefined) || undefined;
    if (metadata?.pendingInterrupt || metadata?.status === 'awaiting_approval') {
      return false;
    }
    return !message.text && !message.thinkingText && !message.toolEvents?.length;
  }, []);

  const upsertPersistedAgentMessage = useCallback(
    (
      conversationId: string,
      persisted: ConversationMessage,
      options?: {
        placeholderId?: ConversationMessage['id'];
        existing?: ConversationMessage | null;
      },
    ) => {
      updateMessagesForConversation(conversationId, (prev) => {
        const updated = [...prev];
        const matchingIndexes = updated
          .map((message, index) => ({ message, index }))
          .filter(({ message }) => {
            if (message.sender !== 'agent') {
              return false;
            }
            if (message.id === persisted.id) {
              return true;
            }
            if (options?.placeholderId !== undefined && message.id === options.placeholderId) {
              return true;
            }
            return Boolean(persisted.turnId && message.turnId === persisted.turnId);
          })
          .map(({ index }) => index);

        const primaryIndex = matchingIndexes[0] ?? updated.length;
        const existing =
          matchingIndexes[0] !== undefined
            ? updated[matchingIndexes[0]]
            : options?.existing || undefined;
        const merged = mergePersistedAgentMessage(persisted, existing);

        if (matchingIndexes[0] !== undefined) {
          updated[primaryIndex] = merged;
        } else {
          updated.push(merged);
        }

        if (matchingIndexes.length <= 1) {
          return updated;
        }

        const duplicatesToRemove = new Set(matchingIndexes.slice(1));
        return updated.filter((_, index) => !duplicatesToRemove.has(index));
      });
    },
    [updateMessagesForConversation],
  );

  const clearPendingInterruptForRun = useCallback(
    (
      conversationId: string,
      runId: string,
      turnId?: string,
    ) => {
      updateMessagesForConversation(conversationId, (prev) => {
        const matchingIndexes = prev
          .map((message, index) => ({ message, index }))
          .filter(({ message }) => {
            if (message.sender !== 'agent') {
              return false;
            }
            const metadata = (message.metadata as ConversationMessageMetadata | undefined) || undefined;
            return metadata?.runId === runId || Boolean(turnId && message.turnId === turnId);
          })
          .map(({ index }) => index);

        if (!matchingIndexes.length) {
          return prev;
        }

        const next = [...prev];
        const chooseScore = (message: ConversationMessage) => (
          (message.text?.length || 0) * 1000 +
          (message.thinkingText?.length || 0) * 100 +
          (message.toolEvents?.length || 0) * 10 +
          ((((message.metadata as ConversationMessageMetadata | undefined) || {}).pendingInterrupt) ? 5 : 0)
        );

        const primaryIndex = matchingIndexes.reduce((best, current) => (
          chooseScore(next[current]) > chooseScore(next[best]) ? current : best
        ), matchingIndexes[0]);

        const merged = matchingIndexes.reduce((acc, index) => {
          const candidate = next[index];
          return {
            ...acc,
            text: (candidate.text?.length || 0) > (acc.text?.length || 0) ? candidate.text : acc.text,
            thinkingText:
              (candidate.thinkingText?.length || 0) > (acc.thinkingText?.length || 0)
                ? candidate.thinkingText
                : acc.thinkingText,
            toolEvents:
              (candidate.toolEvents?.length || 0) > (acc.toolEvents?.length || 0)
                ? candidate.toolEvents
                : acc.toolEvents,
          };
        }, next[primaryIndex]);

        const metadata = {
          ...(((merged.metadata as ConversationMessageMetadata | undefined) || {})),
          runId,
          status: 'running' as AgentRunStatus,
          pendingInterrupt: undefined,
          progressEvents: markInteractionResponseReceived(
            ((merged.metadata as ConversationMessageMetadata | undefined) || {}).progressEvents,
          ),
        };

        next[primaryIndex] = {
          ...merged,
          metadata,
        };

        if (matchingIndexes.length === 1) {
          return next;
        }

        const duplicatesToRemove = new Set(matchingIndexes.filter((index) => index !== primaryIndex));
        return next.filter((_, index) => !duplicatesToRemove.has(index));
      });
    },
    [updateMessagesForConversation],
  );

  const reconcileAgentProgress = useCallback(
    async (
      runInfo: ActiveRunInfo,
      _statusOverride?: AgentRunStatus,
      _options?: {
        metadataOverride?: Partial<ConversationMessageMetadata>;
      },
    ) => {
      void _statusOverride;
      void _options;
      const { runId, conversationId, turnId, placeholderId } = runInfo;
      if (persistInFlightRef.current.has(runId)) {
        pendingReconcileRef.current[runId] = runInfo;
        return;
      }
      const now = Date.now();
      const lastAttempt = lastPersistAttemptRef.current[runId] || 0;
      if (runInfo.status === 'running' && now - lastAttempt < 2000) {
        return;
      }
      lastPersistAttemptRef.current[runId] = now;
      persistInFlightRef.current.add(runId);
      try {
        // Move every chunk already received into the React message before the
        // async canonical read. Chunks arriving during the read remain in the
        // local projection and are considered by the monotonic merge below.
        flushBufferedAgentChunks();
        // The backend run worker is the sole writer for assistant messages.
        // The client only projects the canonical conversation snapshot.
        const detail = await fetchConversationDetail(conversationId);
        const persisted = detail.messages.find((candidate) => (
          candidate.sender === 'agent'
          && (
            candidate.metadata?.runId === runId
            || Boolean(turnId && candidate.turnId === turnId)
          )
        ));
        if (!persisted) {
          return;
        }
        const message = findAgentMessageForRun(conversationId, placeholderId, turnId);
        upsertPersistedAgentMessage(conversationId, persisted, {
          placeholderId,
          existing: message,
        });
        const projectedText = mergePersistedAgentMessage(persisted, message).text || '';
        agentMessageBufferRef.current.set(persisted.id, projectedText);
        if (placeholderId !== persisted.id) {
          agentMessageBufferRef.current.delete(placeholderId);
        }
      } catch (error) {
        console.error('Failed to reconcile canonical agent progress', error);
      } finally {
        persistInFlightRef.current.delete(runId);
        const pending = pendingReconcileRef.current[runId];
        if (pending) {
          delete pendingReconcileRef.current[runId];
          void reconcileAgentProgress(pending);
        }
      }
    },
    [findAgentMessageForRun, flushBufferedAgentChunks, upsertPersistedAgentMessage],
  );

  const syncRunStateToConversation = useCallback(
    async (
      runInfo: ActiveRunInfo,
      status: Exclude<AgentRunStatus, 'queued'>,
      pendingInterrupt?: ConversationMessageMetadata['pendingInterrupt'],
    ) => {
      const agentMessageIndex = findAgentMessageIndexForRun(
        runInfo.conversationId,
        runInfo.placeholderId,
        runInfo.turnId,
        runInfo.runId,
      );
      if (agentMessageIndex >= 0) {
        if (isTerminalRunStatus(status)) {
          updateToolEvents(runInfo.conversationId, agentMessageIndex, (events) =>
            settleRunningToolEventsForStatus(events, status) || events,
          );
        }
        updateMessageMetadataAtIndex(runInfo.conversationId, agentMessageIndex, (metadata) => ({
          ...metadata,
          runId: runInfo.runId,
          status,
          pendingInterrupt: status === 'awaiting_approval' ? pendingInterrupt : undefined,
        }));
      }
      await reconcileAgentProgress(
        { ...runInfo, status },
        status,
        pendingInterrupt
          ? {
              metadataOverride: {
                pendingInterrupt,
              },
            }
          : {
              metadataOverride: {
                pendingInterrupt: undefined,
              },
            },
      );
    },
    [findAgentMessageIndexForRun, reconcileAgentProgress, updateMessageMetadataAtIndex, updateToolEvents],
  );

  const applyRunStatusToConversation = useCallback((
    runInfo: ActiveRunInfo,
    status: Awaited<ReturnType<typeof getRunStatus>>,
  ) => {
    const normalizedStatus = normalizeRunStatus(status.status);
    const pendingInterrupt = status.status === 'awaiting_approval'
      ? status.pendingInterrupt
      : undefined;
    let targetIndex = findAgentMessageIndexForRun(
      runInfo.conversationId,
      runInfo.placeholderId,
      runInfo.turnId,
      runInfo.runId,
    );
    if (targetIndex < 0 && pendingInterrupt) {
      ensureAgentPlaceholder(runInfo.conversationId, runInfo.placeholderId, runInfo.turnId, false);
      targetIndex = findAgentMessageIndexForRun(
        runInfo.conversationId,
        runInfo.placeholderId,
        runInfo.turnId,
        runInfo.runId,
      );
    }
    if (targetIndex < 0) {
      return;
    }
    updateMessageMetadataAtIndex(runInfo.conversationId, targetIndex, (metadata) => ({
      ...metadata,
      runId: runInfo.runId,
      status: normalizedStatus,
      pendingInterrupt,
    }));
    if (status.status === 'awaiting_approval') {
      registerActiveRun({
        ...runInfo,
        status: 'awaiting_approval',
      });
      setConversationAttention(
        runInfo.conversationId,
        'awaiting_approval',
        pendingInterrupt?.title || pendingInterrupt?.description || 'Waiting for your input.',
      );
    } else if (isTerminalRunStatus(status.status)) {
      removeActiveRun(runInfo.runId);
    }
  }, [
    ensureAgentPlaceholder,
    findAgentMessageIndexForRun,
    registerActiveRun,
    removeActiveRun,
    setConversationAttention,
    updateMessageMetadataAtIndex,
  ]);

  const bufferAgentChunk = useCallback((conversationId: string, index: number, chunk: string) => {
    if (!conversationId || !chunk || index < 0) {
      return;
    }
    const conversationBuffer = agentChunkBufferRef.current.get(conversationId) ?? new Map();
    const bufferedText = conversationBuffer.get(index) || '';
    conversationBuffer.set(index, combineBufferedAgentText(conversationId, bufferedText, chunk));
    agentChunkBufferRef.current.set(conversationId, conversationBuffer);
    if (agentChunkFlushTimerRef.current === null) {
      agentChunkFlushTimerRef.current = window.requestAnimationFrame(() => {
        agentChunkFlushTimerRef.current = null;
        flushBufferedAgentChunks();
      });
    }
  }, [combineBufferedAgentText, flushBufferedAgentChunks]);

  useEffect(() => {
    return () => {
      if (agentChunkFlushTimerRef.current !== null) {
        window.cancelAnimationFrame(agentChunkFlushTimerRef.current);
        agentChunkFlushTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const interval = window.setInterval(() => {
      const runs = Object.values(activeRunsRef.current);
      runs.forEach((run) => {
        if (run.status === 'running') {
          void reconcileAgentProgress(run);
        }
      });
    }, 2000);
    return () => window.clearInterval(interval);
  }, [reconcileAgentProgress]);

  const getPrimaryInterruptAction = useCallback((
    pendingInterrupt?: ConversationMessageMetadata['pendingInterrupt'],
  ): { name?: string; args?: Record<string, unknown> } | undefined => {
    const actionRequests = Array.isArray(pendingInterrupt?.actionRequests) ? pendingInterrupt.actionRequests : [];
    return actionRequests[0];
  }, []);

  const getInterruptKind = useCallback((
    pendingInterrupt?: ConversationMessageMetadata['pendingInterrupt'],
  ): 'approval' | 'clarification' => {
    if (pendingInterrupt?.kind === 'approval') {
      return 'approval';
    }
    if (pendingInterrupt?.kind === 'clarification') {
      return 'clarification';
    }

    const responseSpec =
      pendingInterrupt?.responseSpec && typeof pendingInterrupt.responseSpec === 'object'
        ? pendingInterrupt.responseSpec
        : undefined;
    if (responseSpec) {
      return 'clarification';
    }

    const actions = Array.isArray(pendingInterrupt?.actions) ? pendingInterrupt.actions : [];
    const actionRequests = Array.isArray(pendingInterrupt?.actionRequests) ? pendingInterrupt.actionRequests : [];
    const reviewConfigs = Array.isArray(pendingInterrupt?.reviewConfigs) ? pendingInterrupt.reviewConfigs : [];
    const interruptTitle = typeof pendingInterrupt?.title === 'string' ? pendingInterrupt.title.trim().toLowerCase() : '';
    const interruptDescription = typeof pendingInterrupt?.description === 'string'
      ? pendingInterrupt.description.trim().toLowerCase()
      : '';
    const hasClarificationRequest = actionRequests.some((request) => {
      const name = typeof request?.name === 'string' ? request.name.trim().toLowerCase() : '';
      return name.includes('clarification');
    });
    const hasClarificationReviewConfig = reviewConfigs.some((config) => {
      const name = typeof config?.action_name === 'string' ? config.action_name.trim().toLowerCase() : '';
      return name.includes('clarification');
    });
    const hasApprovalConfig = actionRequests.length > 0 || reviewConfigs.length > 0;
    const hasClarificationAction = actions.some((action) => {
      if (!action || typeof action !== 'object') {
        return false;
      }
      if (action.id === 'clarification-text') {
        return true;
      }
      if (action.payload && typeof action.payload === 'object' && 'selectedChoiceId' in action.payload) {
        return true;
      }
      return false;
    });

    if (
      hasClarificationRequest ||
      hasClarificationReviewConfig ||
      /clarification|need(s)? more detail|question/i.test(interruptTitle) ||
      /clarification|need(s)? more detail|question/i.test(interruptDescription)
    ) {
      return 'clarification';
    }

    if (hasClarificationAction && !hasApprovalConfig) {
      return 'clarification';
    }

    return 'approval';
  }, []);

  const isPlanApprovalInterrupt = useCallback((
    pendingInterrupt?: ConversationMessageMetadata['pendingInterrupt'],
  ): boolean => {
    if (getInterruptKind(pendingInterrupt) === 'clarification') {
      return false;
    }
    const actionRequests = Array.isArray(pendingInterrupt?.actionRequests) ? pendingInterrupt.actionRequests : [];
    const reviewConfigs = Array.isArray(pendingInterrupt?.reviewConfigs) ? pendingInterrupt.reviewConfigs : [];
    const firstActionName = typeof actionRequests[0]?.name === 'string'
      ? actionRequests[0].name.trim().toLowerCase()
      : '';
    if (firstActionName === 'request_plan_approval') {
      return true;
    }
    if (firstActionName && firstActionName.includes('plan') && firstActionName.includes('approval')) {
      return true;
    }
    return reviewConfigs.some((config) => {
      const name = typeof config?.action_name === 'string' ? config.action_name.trim().toLowerCase() : '';
      return name === 'request_plan_approval' || (name.includes('plan') && name.includes('approval'));
    });
  }, [getInterruptKind]);

  const interruptFieldKey = useCallback((
    messageKey: string,
    field: 'feedback' | 'edit-json' | 'reject-note' | 'clarification-text',
  ): string => `${messageKey}:${field}`, []);

  const interruptActionFieldKey = useCallback((messageKey: string, actionId: string): string => (
    `${messageKey}:action:${actionId}`
  ), []);

  const getAllowedDecisions = useCallback((
    pendingInterrupt?: ConversationMessageMetadata['pendingInterrupt'],
  ): Array<'approve' | 'edit' | 'reject'> => {
    const defaults: Array<'approve' | 'edit' | 'reject'> = ['approve', 'edit', 'reject'];
    if (getInterruptKind(pendingInterrupt) === 'clarification') {
      return [];
    }
    const actionRequests = Array.isArray(pendingInterrupt?.actionRequests) ? pendingInterrupt.actionRequests : [];
    const reviewConfigs = Array.isArray(pendingInterrupt?.reviewConfigs) ? pendingInterrupt.reviewConfigs : [];
    if (reviewConfigs.length) {
      const firstActionName = typeof actionRequests[0]?.name === 'string' ? actionRequests[0]?.name : undefined;
      const matchingConfigs = firstActionName
        ? reviewConfigs.filter((config) => config?.action_name === firstActionName)
        : reviewConfigs;
      const allowed = Array.from(
        new Set(
          matchingConfigs.flatMap((config) =>
            Array.isArray(config?.allowed_decisions) ? config.allowed_decisions : [],
          ),
        ),
      ).filter(
        (value): value is 'approve' | 'edit' | 'reject' => value === 'approve' || value === 'edit' || value === 'reject',
      );
      if (allowed.length) {
        return allowed;
      }
    }
    return defaults;
  }, [getInterruptKind]);

  const getInterruptActions = useCallback((
    pendingInterrupt?: ConversationMessageMetadata['pendingInterrupt'],
  ): RenderableInterruptAction[] => {
    const interruptActions = Array.isArray(pendingInterrupt?.actions)
      ? pendingInterrupt.actions.filter(
          (action): action is InterruptAction =>
            Boolean(action) &&
            typeof action === 'object' &&
            !Array.isArray(action) &&
            typeof action.id === 'string' &&
            typeof action.label === 'string',
        )
      : [];
    if (interruptActions.length) {
      const responseSpec = pendingInterrupt?.responseSpec;
      const clarificationChoices = Array.isArray(responseSpec?.choices) ? responseSpec.choices : [];
      return interruptActions.map((action) => ({
        ...action,
        description:
          typeof action.payload?.selectedChoiceId === 'string'
            ? clarificationChoices.find((choice) => choice.id === action.payload?.selectedChoiceId)?.description
            : clarificationChoices.find((choice) => choice.id === action.id)?.description,
        source: 'dynamic',
      }));
    }

    if (getInterruptKind(pendingInterrupt) === 'clarification') {
      const responseSpec = pendingInterrupt?.responseSpec;
      const clarificationChoices = Array.isArray(responseSpec?.choices) ? responseSpec.choices : [];
      const derivedActions: RenderableInterruptAction[] = clarificationChoices.map((choice) => ({
        id: `choice:${choice.id}`,
        label: choice.label,
        description: choice.description,
        style: 'secondary',
        inputMode: 'none',
        value: choice.value,
        source: 'clarification-choice',
        choiceId: choice.id,
      }));
      if (responseSpec?.multiple && derivedActions.length) {
        derivedActions.push({
          id: 'clarification-submit',
          label: responseSpec?.submitLabel || 'Continue',
          style: 'primary',
          inputMode: 'none',
          source: 'clarification-text',
        });
      }
      const inputMode = responseSpec?.inputMode || 'text';
      if (inputMode === 'text' || inputMode === 'text_or_choice' || !derivedActions.length) {
        derivedActions.push({
          id: 'clarification-text',
          label: responseSpec?.submitLabel || 'Continue',
          style: 'primary',
          inputMode: 'text',
          placeholder: responseSpec?.placeholder || 'Type your answer for the agent',
          submitLabel: responseSpec?.submitLabel || 'Continue',
          source: 'clarification-text',
        });
      }
      return derivedActions;
    }

    const isPlanApproval = isPlanApprovalInterrupt(pendingInterrupt);
    return getAllowedDecisions(pendingInterrupt).map((decision) => {
      if (decision === 'approve') {
        return {
          id: 'approve',
          label: 'Approve',
          style: 'primary',
          inputMode: 'none',
          source: 'approval',
          legacyDecision: 'approve',
        } satisfies RenderableInterruptAction;
      }
      if (decision === 'edit') {
        return {
          id: 'edit',
          label: 'Edit',
          style: 'secondary',
          inputMode: 'text',
          placeholder: isPlanApproval
            ? 'Describe the revisions you want before the agent resubmits the plan'
            : 'Optional edit feedback or updated args JSON',
          submitLabel: 'Save Changes',
          source: 'approval',
          legacyDecision: 'edit',
        } satisfies RenderableInterruptAction;
      }
      return {
        id: 'reject',
        label: 'Reject',
        style: 'danger',
        inputMode: 'text',
        placeholder: 'Reason for rejection (optional)',
        submitLabel: 'Confirm Rejection',
        confirm: true,
        source: 'approval',
        legacyDecision: 'reject',
      } satisfies RenderableInterruptAction;
    });
  }, [getAllowedDecisions, getInterruptKind, isPlanApprovalInterrupt]);

  const waitForInterruptResumeReady = useCallback(
    async (
      runId: string,
      expected: 'approval' | 'clarification' | 'action',
    ): Promise<boolean> => {
      const deadline = Date.now() + 3000;
      while (Date.now() < deadline) {
        try {
          const status = await getRunStatus(runId);
          if (status.status === 'awaiting_approval') {
            const interruptKind = getInterruptKind(status.pendingInterrupt);
            if (expected === 'approval' && interruptKind !== 'clarification') {
              return true;
            }
            if (expected === 'clarification' && interruptKind === 'clarification') {
              return true;
            }
            if (
              expected === 'action' &&
              Array.isArray(status.pendingInterrupt?.actions) &&
              status.pendingInterrupt.actions.length > 0
            ) {
              return true;
            }
          }
        } catch (error) {
          console.error('Failed to poll run status before interrupt retry', error);
        }
        await new Promise((resolve) => window.setTimeout(resolve, 200));
      }
      return false;
    },
    [getInterruptKind],
  );

  const submitInterruptWithRetry = useCallback(
    async <T,>(
      runId: string,
      expected: 'approval' | 'clarification' | 'action',
      submit: () => Promise<T>,
    ): Promise<T> => {
      try {
        return await submit();
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error || '');
        if (!/Run is not awaiting/i.test(message)) {
          throw error;
        }
        const ready = await waitForInterruptResumeReady(runId, expected);
        if (!ready) {
          throw error;
        }
        return submit();
      }
    },
    [waitForInterruptResumeReady],
  );

  const handleStreamChunk = useCallback((
    conversationId: string,
    agentMessageIndex: number,
    chunk: AgentStreamChunk,
    runId?: string,
  ) => {
    const rawChunkType = (chunk as { type?: string }).type;
    if (rawChunkType === 'interaction_gate_skipped') {
      return;
    }

    const markStreamingState = (
      metadata: ConversationMessageMetadata | undefined,
    ): ConversationMessageMetadata => {
      const nextMetadata = { ...(metadata || {}) };
      if (runId) {
        nextMetadata.runId = runId;
      }
      // Any real stream activity after resume means the prior interrupt has been
      // consumed; keeping it here causes stale approval/clarification cards to linger.
      nextMetadata.status = 'running';
      nextMetadata.pendingInterrupt = undefined;
      return nextMetadata;
    };

    if (chunk.type === 'keepalive') {
      setStreamingForConversation(conversationId, true);
      setConversationAttention(conversationId, 'running', 'Working through the current request.');
      return;
    }

    if (chunk.type === 'progress') {
      updateMessageMetadataAtIndex(conversationId, agentMessageIndex, (metadata) => {
        const nextMetadata = markStreamingState(metadata);
        const previousEvents = nextMetadata.progressEvents || [];
        const nextEvent = {
          phase: chunk.phase,
          label: chunk.label,
          detail: chunk.detail,
          status: chunk.status,
          stepIndex: chunk.stepIndex,
          stepCount: chunk.stepCount,
          toolName: chunk.toolName,
          artifactPath: chunk.artifactPath,
          timestamp: chunk.timestamp || new Date().toISOString(),
        };
        const lastEvent = previousEvents[previousEvents.length - 1];
        const isDuplicate = lastEvent
          && lastEvent.phase === nextEvent.phase
          && lastEvent.label === nextEvent.label
          && lastEvent.status === nextEvent.status
          && lastEvent.detail === nextEvent.detail
          && lastEvent.stepIndex === nextEvent.stepIndex
          && lastEvent.stepCount === nextEvent.stepCount
          && lastEvent.toolName === nextEvent.toolName
          && lastEvent.artifactPath === nextEvent.artifactPath;
        const settledPreviousEvents = nextEvent.status === 'running'
          ? previousEvents.map((event) => (
            event.status === 'running' ? { ...event, status: 'completed' as const } : event
          ))
          : previousEvents;
        const progressEvents = isDuplicate ? previousEvents : [...settledPreviousEvents, nextEvent].slice(-80);
        return {
          ...nextMetadata,
          progressEvents,
        };
      });
      if (chunk.label?.trim()) {
        setConversationAttention(conversationId, 'running', chunk.detail?.trim() || chunk.label.trim());
      }
      return;
    }

    if (chunk.type === 'policy') {
      const nextRunPolicy = sanitizeRunPolicy({
        skill: chunk.skill,
        requiresHitlPlan: chunk.requiresHitlPlan,
        requiresArtifacts: chunk.requiresArtifacts,
        requiredArtifactsMode: chunk.requiredArtifactsMode,
        prePlanSearchLimit: chunk.prePlanSearchLimit,
        prePlanSearchUsed: chunk.prePlanSearchUsed,
      });
      updateMessageMetadataAtIndex(conversationId, agentMessageIndex, (metadata) => ({
        ...markStreamingState(metadata),
        runPolicy: nextRunPolicy,
      }));
      return;
    }

    if (chunk.type === 'model_start' || chunk.type === 'model_end') {
      updateMessageMetadataAtIndex(conversationId, agentMessageIndex, markStreamingState);
      return;
    }

    if (chunk.type === 'thought') {
      updateMessageMetadataAtIndex(conversationId, agentMessageIndex, markStreamingState);
      if (isInternalStreamContent(chunk.content || '')) {
        return;
      }
      appendAgentThought(conversationId, agentMessageIndex, chunk.content || '');
      if (chunk.content?.trim()) {
        setConversationAttention(conversationId, 'running', chunk.content);
      }
      return;
    }

    if (chunk.type === 'tool_start') {
      updateMessageMetadataAtIndex(conversationId, agentMessageIndex, markStreamingState);
      if (isInternalStreamContent(chunk.content || chunk.name || '')) {
        return;
      }
      appendToolStart(conversationId, agentMessageIndex, chunk);
      setConversationAttention(
        conversationId,
        'running',
        `${getFriendlyToolName(chunk.name || chunk.content || '')}…`,
      );
      return;
    }

    if (chunk.type === 'workspace_files_changed') {
      scheduleWorkspaceFilesRefresh(chunk.workspaceId);
      return;
    }

    if (chunk.type === 'tool_end') {
      updateMessageMetadataAtIndex(conversationId, agentMessageIndex, markStreamingState);
      if (chunk.dashboardArtifact) {
        mergeDashboardArtifact(chunk.dashboardArtifact);
      }
      appendToolEnd(conversationId, agentMessageIndex, chunk);
      const streamLabel = chunk.name || 'tool';
      const streamRaw = chunk.content?.trim();
      const friendly = streamRaw
        ? translateToolChunkForStorage(streamRaw, streamLabel, 160) ?? trimMilestone(streamRaw)
        : '';
      setConversationAttention(
        conversationId,
        'running',
        friendly || `${getFriendlyToolName(streamLabel)} · done`,
      );
      return;
    }

    if (chunk.type === 'tool_error') {
      updateMessageMetadataAtIndex(conversationId, agentMessageIndex, markStreamingState);
      appendToolEnd(conversationId, agentMessageIndex, chunk, 'error');
      const errLabel = chunk.name || 'tool';
      const errRaw = chunk.content?.trim();
      const translatedErr = translateToolChunkForStorage(errRaw || '', errLabel, 160);
      const benignAttention = isBenignToolStreamContent(errRaw || '')
        || (translatedErr && /File already exists,\s*switching to edit mode/i.test(translatedErr));
      setConversationAttention(
        conversationId,
        'running',
        benignAttention && translatedErr
          ? translatedErr
          : benignAttention
            ? 'File already exists, switching to edit mode.'
            : translatedErr?.trim()
              ? translatedErr.trim()
              : `${getFriendlyToolName(errLabel)} hit a snag—details are in the activity log.`,
      );
      return;
    }

    if (chunk.type === 'dashboard_artifact') {
      mergeDashboardArtifact(chunk.dashboardArtifact);
      return;
    }

    if (chunk.type === 'interrupt') {
      const isSyntheticImplicitInterrupt =
        chunk.displayPayload?.source === 'implicit_input_guard' &&
        chunk.displayPayload?.synthetic === true;
      if (isSyntheticImplicitInterrupt) {
        const conversationBuffer = agentChunkBufferRef.current.get(conversationId);
        if (conversationBuffer) {
          conversationBuffer.delete(agentMessageIndex);
          if (!conversationBuffer.size) {
            agentChunkBufferRef.current.delete(conversationId);
          }
        }
        updateMessagesForConversation(conversationId, (prevMessages) => {
          const updated = [...prevMessages];
          const target = updated[agentMessageIndex];
          if (!target) {
            return updated;
          }
          updated[agentMessageIndex] = {
            ...target,
            text: '',
          };
          if (target.id !== undefined && target.id !== null) {
            agentMessageBufferRef.current.set(target.id, '');
          }
          return updated;
        });
      }
      updateMessageMetadataAtIndex(conversationId, agentMessageIndex, (metadata) => ({
        ...metadata,
        ...(runId ? { runId } : {}),
        status: 'awaiting_approval',
        pendingInterrupt: {
          kind: chunk.kind,
          interruptId: chunk.interruptId,
          title: chunk.title,
          description: chunk.description,
          stepIndex: chunk.stepIndex,
          stepCount: chunk.stepCount,
          actions: chunk.actions,
          actionRequests: chunk.actionRequests,
          reviewConfigs: chunk.reviewConfigs,
          responseSpec: chunk.responseSpec,
          displayPayload: chunk.displayPayload,
          interactionRequest: chunk.interactionRequest,
        },
      }));
      setConversationAttention(
        conversationId,
        'awaiting_approval',
        chunk.title || chunk.description || 'Waiting for your input.',
      );
      return;
    }

    if (chunk.type === 'interaction') {
      const interactionRequest = chunk.message as InteractionRequest;
      const metadataPayload = (
        interactionRequest.metadata && typeof interactionRequest.metadata === 'object'
          ? interactionRequest.metadata
          : undefined
      ) as Record<string, unknown> | undefined;
      const interruptKind = isClarificationInteractionRequest(interactionRequest) ? 'clarification' : 'approval';
      updateMessageMetadataAtIndex(conversationId, agentMessageIndex, (metadata) => ({
        ...metadata,
        ...(runId ? { runId } : {}),
        status: 'awaiting_approval',
        pendingInterrupt: {
          ...(metadata?.pendingInterrupt || {}),
          kind: interruptKind,
          displayPayload: metadataPayload || metadata?.pendingInterrupt?.displayPayload,
          interactionRequest,
        },
      }));
      setConversationAttention(
        conversationId,
        'awaiting_approval',
        'Waiting for your input on the custom form.',
      );
      return;
    }

    if (chunk.type === 'token' || chunk.type === 'chunk') {
      updateMessageMetadataAtIndex(conversationId, agentMessageIndex, (metadata) => ({
        ...markStreamingState(metadata),
        bodySource: 'assistant',
      }));
      if (chunk.role && chunk.role !== 'assistant') {
        return;
      }
      if (isInternalStreamContent(chunk.content || '')) {
        return;
      }
      bufferAgentChunk(conversationId, agentMessageIndex, chunk.content || '');
      return;
    }

    if (chunk.type === 'contract_error') {
      setConversationAttention(conversationId, 'failed', chunk.message || 'Artifact contract failed.');
      return;
    }

    if (chunk.type === 'error') {
      setConversationAttention(conversationId, 'failed', chunk.message || 'Agent stream failed.');
    }
  }, [
    appendAgentThought,
    appendToolEnd,
    appendToolStart,
    bufferAgentChunk,
    mergeDashboardArtifact,
    scheduleWorkspaceFilesRefresh,
    setConversationAttention,
    setStreamingForConversation,
    updateMessageMetadataAtIndex,
    updateMessagesForConversation,
  ]);

  const streamRunForConversation = useCallback(
    async (runInfo: ActiveRunInfo, replayFromStart = false, resumeAfterId?: string) => {
      const { conversationId, runId, turnId, placeholderId } = runInfo;
      // Mark the run as actively handled before any state updates land so the
      // resume effect does not start a second stream for the same run.
      resumeAttemptedRef.current.add(runId);
      resumeInFlightRef.current.add(runId);
      cancelStreamForConversation(conversationId);
      const initialAgentMessageIndex = ensureAgentPlaceholder(conversationId, placeholderId, turnId, replayFromStart);
      if (initialAgentMessageIndex < 0) {
        if (STREAM_DEBUG_ENABLED) {
          console.debug('[WorkspacePage] missing placeholder', { runId, conversationId });
        }
        removeActiveRun(runId);
        return;
      }

      if (replayFromStart) {
        agentChunkBufferRef.current.delete(conversationId);
        agentMessageBufferRef.current.set(placeholderId, '');
      }

      const controller = new AbortController();
      streamAbortMapRef.current.set(conversationId, controller);
      setStreamingForConversation(conversationId, true);
      setConversationAttention(conversationId, 'running', 'Streaming the latest agent updates...');
      let finalStatus: AgentRunStatus = 'completed';
      let lastStreamId = resumeAfterId || runInfo.lastStreamId;
      let latestStatusSnapshot:
        | Awaited<ReturnType<typeof getRunStatus>>
        | null = null;
      let latestInterrupt:
        | ConversationMessageMetadata['pendingInterrupt']
        | undefined;

      try {
        if (STREAM_DEBUG_ENABLED) {
          console.debug('[WorkspacePage] start stream', { runId, conversationId });
        }
        await streamAgentRun(
          runId,
          (chunk) => {
            const agentMessageIndex = (() => {
              const resolved = findAgentMessageIndexForRun(conversationId, placeholderId, turnId, runId);
              return resolved >= 0 ? resolved : initialAgentMessageIndex;
            })();
            const resumableChunk = chunk as AgentStreamChunk & { id?: string };
            if (typeof resumableChunk.id === 'string') {
              lastStreamId = resumableChunk.id;
            }
            if (chunk.type === 'interrupt') {
              latestInterrupt = {
                kind: chunk.kind,
                interruptId: chunk.interruptId,
                title: chunk.title,
                description: chunk.description,
                stepIndex: chunk.stepIndex,
                stepCount: chunk.stepCount,
                actions: chunk.actions,
                actionRequests: chunk.actionRequests,
                reviewConfigs: chunk.reviewConfigs,
                responseSpec: chunk.responseSpec,
                displayPayload: chunk.displayPayload,
                interactionRequest: chunk.interactionRequest,
              };
            }
            handleStreamChunk(conversationId, agentMessageIndex, chunk, runId);
          },
          controller.signal,
          replayFromStart ? undefined : (resumeAfterId || runInfo.lastStreamId)
        );
      } catch (error) {
        const supersededByNewerStream = streamAbortMapRef.current.get(conversationId) !== controller;
        const agentMessageIndex = (() => {
          const resolved = findAgentMessageIndexForRun(conversationId, placeholderId, turnId, runId);
          return resolved >= 0 ? resolved : initialAgentMessageIndex;
        })();
        if ((error as DOMException)?.name === 'AbortError') {
          if (stopRequestedRef.current) {
            finalStatus = 'cancelled';
            setConversationAttention(conversationId, 'cancelled', 'The latest run was stopped.');
          } else if (!supersededByNewerStream) {
            finalStatus = 'cancelled';
            setConversationAttention(conversationId, 'cancelled', 'The latest run was cancelled.');
          }
        } else {
          console.error('Failed to stream agent run', error);
          try {
            latestStatusSnapshot = await getRunStatus(runId);
            finalStatus = latestStatusSnapshot.status;
            latestInterrupt = latestStatusSnapshot.pendingInterrupt ?? latestInterrupt;
          } catch (statusError) {
            console.error('Failed to fetch run status after stream error', statusError);
          }
          if (
            finalStatus === 'awaiting_approval'
            || finalStatus === 'completed'
            || finalStatus === 'cancelled'
          ) {
            if (finalStatus === 'awaiting_approval' && latestInterrupt) {
              updateMessageMetadataAtIndex(conversationId, agentMessageIndex, (metadata) => ({
                ...metadata,
                ...(runId ? { runId } : {}),
                status: 'awaiting_approval',
                pendingInterrupt: latestInterrupt,
              }));
            }
          } else {
            finalStatus = 'failed';
            setConversationAttention(conversationId, 'failed', 'Sorry, something went wrong.');
          }
        }
      } finally {
        const supersededByNewerStream = streamAbortMapRef.current.get(conversationId) !== controller;
        let latestRunMeta:
          | Awaited<ReturnType<typeof getRunStatus>>
          | null = latestStatusSnapshot;
        try {
          latestRunMeta = await getRunStatus(runId);
          finalStatus = latestRunMeta.status;
          // The stream can close before the backend worker updates Redis from
          // "running" to its settled terminal/approval state. Poll briefly so
          // we don't persist a stale running bubble and drop the pending interrupt.
          if (finalStatus === 'running' || finalStatus === 'queued') {
            for (let attempt = 0; attempt < 8; attempt += 1) {
              await new Promise((resolve) => window.setTimeout(resolve, 250));
              latestRunMeta = await getRunStatus(runId);
              finalStatus = latestRunMeta.status;
              if (finalStatus !== 'running' && finalStatus !== 'queued') {
                break;
              }
            }
          }
          if (finalStatus === 'awaiting_approval' && !latestRunMeta?.pendingInterrupt && !latestInterrupt) {
            for (let attempt = 0; attempt < 8; attempt += 1) {
              await new Promise((resolve) => window.setTimeout(resolve, 250));
              latestRunMeta = await getRunStatus(runId);
              finalStatus = latestRunMeta.status;
              if (latestRunMeta.pendingInterrupt) {
                break;
              }
            }
          }
        } catch (statusError) {
          console.error('Failed to fetch final run status', statusError);
        }
        const effectivePendingInterrupt = latestRunMeta ? latestRunMeta.pendingInterrupt : latestInterrupt;
        const agentMessageIndexForFinalStatus = (() => {
          const resolved = findAgentMessageIndexForRun(conversationId, placeholderId, turnId, runId);
          return resolved >= 0 ? resolved : initialAgentMessageIndex;
        })();
        const shouldApplyPendingInterrupt =
          finalStatus === 'awaiting_approval' && Boolean(effectivePendingInterrupt);
        if (!supersededByNewerStream && shouldApplyPendingInterrupt) {
            finalStatus = 'awaiting_approval';
            updateMessageMetadataAtIndex(conversationId, agentMessageIndexForFinalStatus, (metadata) => ({
              ...metadata,
              ...(runId ? { runId } : {}),
              status: 'awaiting_approval',
              pendingInterrupt: effectivePendingInterrupt,
            }));
        }
        if (STREAM_DEBUG_ENABLED) {
          console.debug('[WorkspacePage] stream finished', { runId, status: finalStatus });
        }
        flushBufferedAgentChunks();
        if (!supersededByNewerStream && (finalStatus === 'running' || finalStatus === 'queued')) {
          const reconnectAttempts = (runInfo.streamReconnectAttempts || 0) + 1;
          if (reconnectAttempts > 5) {
            const failedStatus: AgentRunStatus = 'failed';
            await syncRunStateToConversation(
              {
                ...runInfo,
                status: failedStatus,
                lastStreamId,
              },
              failedStatus,
              undefined,
            );
            setConversationAttention(
              conversationId,
              failedStatus,
              'The run stream did not settle after several reconnects.',
            );
            setStreamingForConversation(conversationId, false);
            if (streamAbortMapRef.current.get(conversationId) === controller) {
              streamAbortMapRef.current.delete(conversationId);
            }
            stopRequestedRef.current = false;
            resumeInFlightRef.current.delete(runId);
            removeActiveRun(runId);
          } else {
            const resumedRunInfo: ActiveRunInfo = {
              ...runInfo,
              status: 'running',
              lastStreamId,
              streamReconnectAttempts: reconnectAttempts,
            };
            registerActiveRun(resumedRunInfo);
            setConversationAttention(conversationId, 'running', 'Streaming the latest agent updates...');
            if (streamAbortMapRef.current.get(conversationId) === controller) {
              streamAbortMapRef.current.delete(conversationId);
            }
            window.setTimeout(() => {
              const activeRun = activeRunsRef.current[runId];
              if (!activeRun || activeRun.status !== 'running') {
                return;
              }
              void streamRunForConversation(activeRun, false, activeRun.lastStreamId);
            }, Math.min(10000, 1000 * reconnectAttempts));
          }
        } else if (!supersededByNewerStream) {
          const normalizedFinalStatus = normalizeRunStatus(finalStatus);
          await syncRunStateToConversation(
            {
              ...runInfo,
              status: normalizedFinalStatus,
              lastStreamId,
            },
            normalizedFinalStatus,
            normalizedFinalStatus === 'awaiting_approval' ? effectivePendingInterrupt : undefined,
          );
          setConversationAttention(
            conversationId,
            normalizedFinalStatus,
            normalizedFinalStatus === 'awaiting_approval'
              ? effectivePendingInterrupt?.title || effectivePendingInterrupt?.description || 'Waiting for your input.'
              : normalizedFinalStatus === 'completed'
                ? 'The latest run completed.'
                : normalizedFinalStatus === 'cancelled'
                  ? 'The latest run was stopped.'
                  : latestRunMeta?.error || 'The latest run failed.',
          );
          setStreamingForConversation(conversationId, false);
          if (streamAbortMapRef.current.get(conversationId) === controller) {
            streamAbortMapRef.current.delete(conversationId);
          }
          stopRequestedRef.current = false;
          resumeInFlightRef.current.delete(runId);
          if (
            shouldRefreshWorkspaceFilesForRunStatus(normalizedFinalStatus)
            && selectedWorkspaceIdRef.current === runInfo.workspaceId
          ) {
            if (workspaceFileRefreshTimerRef.current !== null) {
              window.clearTimeout(workspaceFileRefreshTimerRef.current);
              workspaceFileRefreshTimerRef.current = null;
            }
            await loadFilesForWorkspace(runInfo.workspaceId);
          }
          if (finalStatus === 'awaiting_approval') {
            registerActiveRun({ ...runInfo, status: finalStatus, lastStreamId, streamReconnectAttempts: 0 });
          } else {
            removeActiveRun(runId);
            removeActiveRunsForTurn(conversationId, turnId);
          }
        }
      }
    },
    [
      registerActiveRun,
      cancelStreamForConversation,
      ensureAgentPlaceholder,
      handleStreamChunk,
      flushBufferedAgentChunks,
      findAgentMessageIndexForRun,
      removeActiveRun,
      removeActiveRunsForTurn,
      loadFilesForWorkspace,
      setConversationAttention,
      setStreamingForConversation,
      syncRunStateToConversation,
      updateMessageMetadataAtIndex,
    ],
  );

  const launchPreparedAgentRun = useCallback(async (params: {
    workspaceId: string;
    persona: string;
    conversationId: string;
    turnId: string;
    prompt: string;
    historyPayload: Array<{ role: string; content: string }>;
    currentTurnFileIds?: number[];
    taggedFiles?: string[];
    taggedFileRefs?: TaggedFileRef[];
    knowledgeRefs?: Array<{ id: number }>;
    knowledgeBaseIds?: string[];
    internetSearchEnabled?: boolean;
    calendarEventRef?: string;
    calendarSourceId?: string;
  }) => {
    const {
      workspaceId,
      persona,
      conversationId,
      turnId,
      prompt,
      historyPayload,
      currentTurnFileIds,
      taggedFiles,
      taggedFileRefs,
      knowledgeRefs,
      knowledgeBaseIds,
      internetSearchEnabled,
      calendarEventRef,
      calendarSourceId,
    } = params;
    if (!isUsableWorkspaceId(workspaceId)) {
      throw new Error('Cannot start agent run without a valid workspace id.');
    }
    const { runId } = await startAgentRun(
      workspaceId,
      conversationId,
      persona,
      prompt,
      historyPayload.length ? historyPayload : undefined,
      turnId,
      {
        forceReset: true,
        taggedFiles,
        taggedFileRefs,
        knowledgeRefs,
        knowledgeBaseIds,
        currentTurnFileIds,
        internetSearchEnabled,
        calendarEventRef,
        calendarSourceId,
      },
    );
    if (STREAM_DEBUG_ENABLED) {
      console.debug('[WorkspacePage] run started', { runId, conversationId });
    }
    const placeholderId = `agent-${runId}`;
    ensureAgentPlaceholder(conversationId, placeholderId, turnId, true);
    agentMessageBufferRef.current.set(placeholderId, '');
    const runInfo: ActiveRunInfo = {
      runId,
      conversationId,
      workspaceId,
      persona,
      turnId,
      placeholderId,
      status: 'running',
    };
    markRunStreamLaunching(runId);
    registerActiveRun(runInfo);
    setConversationAttention(conversationId, 'running', 'Queued the latest run...');
    await streamRunForConversation(runInfo, true);
    await reconcileAgentProgress(runInfo);
    await refreshConversationHistory(workspaceId);
  }, [
    ensureAgentPlaceholder,
    markRunStreamLaunching,
    reconcileAgentProgress,
    refreshConversationHistory,
    registerActiveRun,
    setConversationAttention,
    streamRunForConversation,
  ]);

  const handleInterruptDecision = useCallback(
    async (
      message: ConversationMessage,
      decision: 'approve' | 'edit' | 'reject',
      pendingInterrupt?: ConversationMessageMetadata['pendingInterrupt'],
    ) => {
      const allowedDecisions = getAllowedDecisions(pendingInterrupt);
      if (!allowedDecisions.includes(decision)) {
        addLocalSystemMessage(`"${decision}" is not allowed for this approval request.`);
        return;
      }
      const runId = findRunIdForMessage(message);
      if (!runId) {
        addLocalSystemMessage('Missing run id for approval action.');
        return;
      }
      updateMessagesForConversation(message.conversationId, (prev) => {
        const next = [...prev];
        const idx = next.findIndex((item) => item.id === message.id);
        if (idx === -1) return next;
        const current = next[idx];
        const metadata = { ...((current.metadata as ConversationMessageMetadata | undefined) || {}) };
        if (!metadata.runId) {
          metadata.runId = runId;
          next[idx] = { ...current, metadata };
        }
        return next;
      });
      const messageKey = String(message.id);
      const primaryAction = getPrimaryInterruptAction(pendingInterrupt);
      const isPlanApproval = isPlanApprovalInterrupt(pendingInterrupt);
      const approvalReview = isPlanApproval ? buildApprovalReview(pendingInterrupt, primaryAction) : null;
      const approvalPlanPath = normalizeWorkspaceRelativePath(approvalReview?.planFilePath || DEFAULT_PLAN_FILE_PATH);
      const activeEditorPath = normalizeWorkspaceRelativePath(selectedFile?.name || selectedFile?.path);
      const editedPlanContent =
        isPlanApproval && approvalPlanPath && activeEditorPath === approvalPlanPath
          ? fileContent.trim()
          : '';
      const feedbackKey = isPlanApproval
        ? interruptFieldKey(messageKey, 'feedback')
        : interruptFieldKey(messageKey, 'reject-note');
      const rawFeedback = (interruptInputByMessageId[feedbackKey] || '').trim();
      setInterruptSubmittingByMessageId((prev) => ({ ...prev, [messageKey]: true }));
      setInterruptErrorByMessageId((prev) => {
        if (!prev[messageKey]) return prev;
        const next = { ...prev };
        delete next[messageKey];
        return next;
      });
      try {
        const options: {
          editedAction?: { name: string; args: Record<string, unknown> };
          message?: string;
        } = {};
        if (decision === 'reject') {
          options.message = rawFeedback || 'Rejected by user';
        }
        if (decision === 'edit') {
          if (isPlanApproval) {
            const originalArgs =
              primaryAction?.args && typeof primaryAction.args === 'object' && !Array.isArray(primaryAction.args)
                ? primaryAction.args
                : {};
            options.editedAction = {
              name: (primaryAction?.name as string) || 'request_plan_approval',
              args: {
                ...originalArgs,
                reviewer_feedback: rawFeedback,
                plan_file_path: approvalPlanPath || DEFAULT_PLAN_FILE_PATH,
                ...(editedPlanContent ? { edited_plan_content: editedPlanContent } : {}),
              },
            };
            options.message = rawFeedback || 'User requested edits.';
          } else {
            const rawEditArgs = (interruptInputByMessageId[interruptFieldKey(messageKey, 'edit-json')] || '').trim();
            let parsedArgs: Record<string, unknown> = {};
            if (rawEditArgs) {
              try {
                const parsed = JSON.parse(rawEditArgs);
                if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                  parsedArgs = parsed as Record<string, unknown>;
                } else {
                  parsedArgs = { reviewer_feedback: rawEditArgs };
                }
              } catch {
                parsedArgs = { reviewer_feedback: rawEditArgs };
              }
              if (!options.message) {
                options.message = 'User requested edits.';
              }
            }
            options.editedAction = {
              name: (primaryAction?.name as string) || 'request_plan_approval',
              args: parsedArgs,
            };
          }
        }
        const resumeResult = await submitInterruptWithRetry(
          runId,
          'approval',
          () => submitRunDecision(runId, decision, options),
        );
        clearPendingInterruptForRun(message.conversationId, runId, message.turnId);
        setInterruptInputByMessageId((prev) => {
          const next = { ...prev };
          delete next[interruptFieldKey(messageKey, 'feedback')];
          delete next[interruptFieldKey(messageKey, 'edit-json')];
          delete next[interruptFieldKey(messageKey, 'reject-note')];
          return next;
        });
        setInterruptErrorByMessageId((prev) => {
          if (!prev[messageKey]) return prev;
          const next = { ...prev };
          delete next[messageKey];
          return next;
        });
        const existingRunInfo = activeRunsRef.current[runId];
        const rebuiltRunInfo = await rebuildRunInfoForMessage(message, runId).catch(() => undefined);
        const runInfo = {
          ...(existingRunInfo || rebuiltRunInfo || {
            runId,
            conversationId: message.conversationId,
            workspaceId: selectedWorkspace?.id || '',
            persona: normalizePersonaName(activeConversationPersona || selectedPersona || DEFAULT_PERSONA_NAME),
            turnId: message.turnId || generateTurnId(),
            placeholderId: message.id,
            status: 'running' as AgentRunStatus,
          }),
          status: 'running' as AgentRunStatus,
        };
        markRunStreamLaunching(runId);
        registerActiveRun(runInfo);
        setConversationAttention(message.conversationId, 'running', 'Resuming the run...');
        if (runInfo) {
          await streamRunForConversation(runInfo, false, resumeResult.streamAfterId);
        } else {
          addLocalSystemMessage('Approval saved. Refreshing stream state...');
        }
      } catch (error) {
        console.error('Failed to submit approval decision', error);
        setInterruptErrorByMessageId((prev) => ({
          ...prev,
          [messageKey]: error instanceof Error ? error.message : 'Failed to submit approval decision.',
        }));
      } finally {
        setInterruptSubmittingByMessageId((prev) => ({ ...prev, [messageKey]: false }));
      }
    },
    [
      activeConversationPersona,
      addLocalSystemMessage,
      fileContent,
      interruptInputByMessageId,
      interruptFieldKey,
      findRunIdForMessage,
      getPrimaryInterruptAction,
      getAllowedDecisions,
      isPlanApprovalInterrupt,
      selectedFile,
      selectedPersona,
      selectedWorkspace?.id,
      rebuildRunInfoForMessage,
      clearPendingInterruptForRun,
      markRunStreamLaunching,
      registerActiveRun,
      setConversationAttention,
      submitInterruptWithRetry,
      streamRunForConversation,
      updateMessagesForConversation,
    ],
  );

  const handleClarificationResponse = useCallback(
    async (
      message: ConversationMessage,
      pendingInterrupt?: ConversationMessageMetadata['pendingInterrupt'],
    ) => {
      if (getInterruptKind(pendingInterrupt) !== 'clarification') {
        addLocalSystemMessage('This interruption expects an approval decision, not a clarification response.');
        return;
      }
      const runId = findRunIdForMessage(message);
      if (!runId) {
        addLocalSystemMessage('Missing run id for clarification response.');
        return;
      }
      const messageKey = String(message.id);
      const textKey = interruptFieldKey(messageKey, 'clarification-text');
      const rawMessage = (interruptInputByMessageId[textKey] || '').trim();
      const structuredQuestions = Array.isArray(pendingInterrupt?.responseSpec?.questions)
        ? pendingInterrupt.responseSpec.questions as InterruptQuestion[]
        : [];
      const structuredAnswers = interruptStructuredAnswersByMessageId[messageKey];
      const hasStructuredQuestionnaire = structuredQuestions.length > 0;
      const hasCompleteStructuredAnswers = hasStructuredQuestionnaire
        ? areStructuredClarificationQuestionsComplete(structuredQuestions, structuredAnswers)
        : false;
      const selectedChoiceIds = interruptSelectedChoicesByMessageId[messageKey] || [];
      const choices = pendingInterrupt?.responseSpec?.choices || [];
      const selectedValues = selectedChoiceIds
        .map((choiceId) => choices.find((choice) => choice.id === choiceId)?.value)
        .filter((value): value is string => typeof value === 'string');
      const structuredSummary = hasStructuredQuestionnaire && structuredAnswers
        ? buildStructuredClarificationMessage(structuredQuestions, structuredAnswers, rawMessage)
        : rawMessage;
      const answersByQuestionId = hasStructuredClarificationAnswers(structuredAnswers)
        ? structuredAnswers
        : undefined;

      if (hasStructuredQuestionnaire && !hasCompleteStructuredAnswers) {
        setInterruptErrorByMessageId((prev) => ({
          ...prev,
          [messageKey]: 'Answer each clarification step before continuing.',
        }));
        return;
      }

      if (!structuredSummary && !selectedChoiceIds.length && !selectedValues.length && !answersByQuestionId) {
        addLocalSystemMessage('Choose an option or enter a clarification response before continuing.');
        return;
      }

      setInterruptSubmittingByMessageId((prev) => ({ ...prev, [messageKey]: true }));
      setInterruptErrorByMessageId((prev) => {
        if (!prev[messageKey]) return prev;
        const next = { ...prev };
        delete next[messageKey];
        return next;
      });
      try {
        const resumeResult = await submitInterruptWithRetry(runId, 'clarification', () =>
          submitRunResponse(runId, {
            message: structuredSummary || undefined,
            selectedChoiceIds: selectedChoiceIds.length ? selectedChoiceIds : undefined,
            selectedValues: selectedValues.length ? selectedValues : undefined,
            answersByQuestionId,
          })
        );
        clearPendingInterruptForRun(message.conversationId, runId, message.turnId);
        setInterruptInputByMessageId((prev) => {
          const next = { ...prev };
          delete next[textKey];
          return next;
        });
        setInterruptStructuredAnswersByMessageId((prev) => {
          if (!prev[messageKey]) {
            return prev;
          }
          const next = { ...prev };
          delete next[messageKey];
          return next;
        });
        setInterruptSelectedChoicesByMessageId((prev) => {
          const next = { ...prev };
          delete next[messageKey];
          return next;
        });
        if (typeof window !== 'undefined' && pendingInterrupt?.interruptId) {
          window.localStorage.removeItem(
            buildClarificationDraftStorageKey(message.conversationId, message.id, pendingInterrupt.interruptId),
          );
        }
        setInterruptErrorByMessageId((prev) => {
          if (!prev[messageKey]) return prev;
          const next = { ...prev };
          delete next[messageKey];
          return next;
        });
        const existingRunInfo = activeRunsRef.current[runId];
        const rebuiltRunInfo = await rebuildRunInfoForMessage(message, runId).catch(() => undefined);
        const runInfo = {
          ...(existingRunInfo || rebuiltRunInfo || {
            runId,
            conversationId: message.conversationId,
            workspaceId: selectedWorkspace?.id || '',
            persona: normalizePersonaName(activeConversationPersona || selectedPersona || DEFAULT_PERSONA_NAME),
            turnId: message.turnId || generateTurnId(),
            placeholderId: message.id,
            status: 'running' as AgentRunStatus,
          }),
          status: 'running' as AgentRunStatus,
        };
        markRunStreamLaunching(runId);
        registerActiveRun(runInfo);
        setConversationAttention(message.conversationId, 'running', 'Resuming the run...');
        if (runInfo) {
          await streamRunForConversation(runInfo, false, resumeResult.streamAfterId);
        } else {
          addLocalSystemMessage('Response saved. Refreshing stream state...');
        }
      } catch (error) {
        console.error('Failed to submit clarification response', error);
        setInterruptErrorByMessageId((prev) => ({
          ...prev,
          [messageKey]: error instanceof Error ? error.message : 'Failed to submit clarification response.',
        }));
      } finally {
        setInterruptSubmittingByMessageId((prev) => ({ ...prev, [messageKey]: false }));
      }
    },
    [
      activeConversationPersona,
      addLocalSystemMessage,
      findRunIdForMessage,
      getInterruptKind,
      interruptFieldKey,
      interruptInputByMessageId,
      interruptStructuredAnswersByMessageId,
      interruptSelectedChoicesByMessageId,
      rebuildRunInfoForMessage,
      selectedPersona,
      selectedWorkspace?.id,
      setConversationAttention,
      clearPendingInterruptForRun,
      markRunStreamLaunching,
      registerActiveRun,
      setInterruptStructuredAnswersByMessageId,
      submitInterruptWithRetry,
      streamRunForConversation,
    ],
  );

  const toggleInterruptSelectedChoice = useCallback((messageKey: string, choiceId: string, multiple: boolean) => {
    setInterruptSelectedChoicesByMessageId((prev) => {
      const current = prev[messageKey] || [];
      let nextChoices: string[];
      if (multiple) {
        nextChoices = current.includes(choiceId)
          ? current.filter((id) => id !== choiceId)
          : [...current, choiceId];
      } else {
        nextChoices = current.length === 1 && current[0] === choiceId ? [] : [choiceId];
      }
      if (!nextChoices.length) {
        const next = { ...prev };
        delete next[messageKey];
        return next;
      }
      return {
        ...prev,
        [messageKey]: nextChoices,
      };
    });
    setInterruptErrorByMessageId((prev) => {
      if (!prev[messageKey]) return prev;
      const next = { ...prev };
      delete next[messageKey];
      return next;
    });
  }, []);

  const handleInteractionSubmit = useCallback(
    async (response: InteractionResponse, request: InteractionRequest, message?: ConversationMessage) => {
      if (!message) {
        throw new Error('Missing message context for Interaction submit action.');
      }
      const runId = findRunIdForMessage(message);
      if (!runId) {
        throw new Error('Missing run id for Interaction submit action.');
      }

      const endpoint = request.resumeAction?.endpoint || 'respond';
      let resumeAfterId: string | undefined;

      if (endpoint === 'decision') {
        const decision = response.decision || 'approve';
        if (decision === 'approve' || decision === 'edit' || decision === 'reject') {
          const options: Parameters<typeof submitRunDecision>[2] = {
            message: response.message,
          };
          if (decision === 'edit' && response.values) {
            const editedAction = response.values.editedAction;
            if (
              editedAction &&
              typeof editedAction === 'object' &&
              !Array.isArray(editedAction) &&
              typeof (editedAction as Record<string, unknown>).name === 'string'
            ) {
              const editedActionRecord = editedAction as Record<string, unknown>;
              options.editedAction = {
                name: editedActionRecord.name as string,
                args: editedActionRecord.args &&
                  typeof editedActionRecord.args === 'object' &&
                  !Array.isArray(editedActionRecord.args)
                  ? editedActionRecord.args as Record<string, unknown>
                  : {},
              };
            } else {
              options.editedAction = {
                name: 'request_plan_approval',
                args: response.values,
              };
            }
          }
          const result = await submitInterruptWithRetry(
            runId,
            'approval',
            () => submitRunDecision(runId, decision, options),
          );
          resumeAfterId = result.streamAfterId;
        }
      } else if (endpoint === 'act') {
        const result = await submitInterruptWithRetry(runId, 'action', () => submitRunAction(runId, {
          actionId: response.actionId,
          text: response.message || '',
        }));
        resumeAfterId = result.streamAfterId;
      } else {
        const result = await submitInterruptWithRetry(
          runId,
          'clarification',
          () => submitRunResponse(runId, buildClarificationPayloadFromInteractionResponse(response)),
        );
        resumeAfterId = result.streamAfterId;
      }

      clearPendingInterruptForRun(message.conversationId, runId, message.turnId);
      const existingRunInfo = activeRunsRef.current[runId];
      const rebuiltRunInfo = await rebuildRunInfoForMessage(message, runId).catch(() => undefined);
      const runInfo = {
        ...(existingRunInfo || rebuiltRunInfo || {
          runId,
          conversationId: message.conversationId,
          workspaceId: selectedWorkspace?.id || '',
          persona: normalizePersonaName(activeConversationPersona || selectedPersona || DEFAULT_PERSONA_NAME),
          turnId: message.turnId || generateTurnId(),
          placeholderId: message.id,
          status: 'running' as AgentRunStatus,
        }),
        status: 'running' as AgentRunStatus,
      };
      markRunStreamLaunching(runId);
      registerActiveRun(runInfo);
      setConversationAttention(message.conversationId, 'running', 'Resuming the run...');
      await streamRunForConversation(runInfo, false, resumeAfterId);
    },
    [
      activeConversationPersona,
      findRunIdForMessage,
      rebuildRunInfoForMessage,
      selectedPersona,
      selectedWorkspace?.id,
      clearPendingInterruptForRun,
      markRunStreamLaunching,
      registerActiveRun,
      setConversationAttention,
      streamRunForConversation,
      submitInterruptWithRetry,
    ],
  );

  const handleInterruptAction = useCallback(
    async (
      message: ConversationMessage,
      action: RenderableInterruptAction,
      pendingInterrupt?: ConversationMessageMetadata['pendingInterrupt'],
    ) => {
      if (action.source === 'approval' && action.legacyDecision) {
        await handleInterruptDecision(message, action.legacyDecision, pendingInterrupt);
        return;
      }

      if (getInterruptKind(pendingInterrupt) === 'clarification' && action.inputMode === 'text') {
        await handleClarificationResponse(message, pendingInterrupt);
        return;
      }

      const runId = findRunIdForMessage(message);
      if (!runId) {
        addLocalSystemMessage('Missing run id for interrupt action.');
        return;
      }

      const messageKey = String(message.id);
      const actionTextKey = interruptActionFieldKey(messageKey, action.id);
      const actionText = (interruptInputByMessageId[actionTextKey] || '').trim();

      if (action.source === 'clarification-choice') {
        if (getInterruptKind(pendingInterrupt) !== 'clarification') {
          addLocalSystemMessage(
            'This run is waiting for a plan approval. Use Approve, Edit plan, or Reject instead of a quick reply.',
          );
          return;
        }
        if (pendingInterrupt?.responseSpec?.multiple && action.choiceId) {
          toggleInterruptSelectedChoice(messageKey, action.choiceId, true);
          return;
        }
        setInterruptSubmittingByMessageId((prev) => ({ ...prev, [messageKey]: true }));
        setInterruptErrorByMessageId((prev) => {
          if (!prev[messageKey]) return prev;
          const next = { ...prev };
          delete next[messageKey];
          return next;
        });
        try {
          const resumeResult = await submitInterruptWithRetry(runId, 'clarification', () =>
            submitRunResponse(runId, {
              selectedChoiceIds: action.choiceId ? [action.choiceId] : undefined,
              selectedValues: action.value ? [action.value] : undefined,
            })
          );
          clearPendingInterruptForRun(message.conversationId, runId, message.turnId);
          setInterruptErrorByMessageId((prev) => {
            if (!prev[messageKey]) return prev;
            const next = { ...prev };
            delete next[messageKey];
            return next;
          });
          const existingRunInfo = activeRunsRef.current[runId];
          const rebuiltRunInfo = await rebuildRunInfoForMessage(message, runId).catch(() => undefined);
          const runInfo = {
            ...(existingRunInfo || rebuiltRunInfo || {
              runId,
              conversationId: message.conversationId,
              workspaceId: selectedWorkspace?.id || '',
              persona: normalizePersonaName(activeConversationPersona || selectedPersona || DEFAULT_PERSONA_NAME),
              turnId: message.turnId || generateTurnId(),
              placeholderId: message.id,
              status: 'running' as AgentRunStatus,
            }),
            status: 'running' as AgentRunStatus,
          };
          markRunStreamLaunching(runId);
          registerActiveRun(runInfo);
          setConversationAttention(message.conversationId, 'running', 'Resuming the run...');
          if (runInfo) {
            await streamRunForConversation(runInfo, false, resumeResult.streamAfterId);
          } else {
            addLocalSystemMessage('Response saved. Refreshing stream state...');
          }
        } catch (error) {
          console.error('Failed to submit clarification choice', error);
          setInterruptErrorByMessageId((prev) => ({
            ...prev,
            [messageKey]: error instanceof Error ? error.message : 'Failed to submit clarification response.',
          }));
        } finally {
          setInterruptSubmittingByMessageId((prev) => ({ ...prev, [messageKey]: false }));
        }
        return;
      }

      if (action.inputMode === 'text' && !actionText) {
        setInterruptErrorByMessageId((prev) => ({
          ...prev,
          [messageKey]: 'This action requires text input before continuing.',
        }));
        return;
      }

      setInterruptSubmittingByMessageId((prev) => ({ ...prev, [messageKey]: true }));
      setInterruptErrorByMessageId((prev) => {
        if (!prev[messageKey]) return prev;
        const next = { ...prev };
        delete next[messageKey];
        return next;
      });
      try {
        const resumeResult = await submitInterruptWithRetry(runId, 'action', () =>
          submitRunAction(runId, {
            actionId: action.id,
            text: actionText || undefined,
          })
        );
        clearPendingInterruptForRun(message.conversationId, runId, message.turnId);
        setInterruptInputByMessageId((prev) => {
          const next = { ...prev };
          Object.keys(next).forEach((key) => {
            if (key.startsWith(`${messageKey}:action:`)) {
              delete next[key];
            }
          });
          return next;
        });
        setInterruptErrorByMessageId((prev) => {
          if (!prev[messageKey]) return prev;
          const next = { ...prev };
          delete next[messageKey];
          return next;
        });
        const existingRunInfo = activeRunsRef.current[runId];
        const rebuiltRunInfo = await rebuildRunInfoForMessage(message, runId).catch(() => undefined);
        const runInfo = {
          ...(existingRunInfo || rebuiltRunInfo || {
            runId,
            conversationId: message.conversationId,
            workspaceId: selectedWorkspace?.id || '',
            persona: normalizePersonaName(activeConversationPersona || selectedPersona || DEFAULT_PERSONA_NAME),
            turnId: message.turnId || generateTurnId(),
            placeholderId: message.id,
            status: 'running' as AgentRunStatus,
          }),
          status: 'running' as AgentRunStatus,
        };
        markRunStreamLaunching(runId);
        registerActiveRun(runInfo);
        setConversationAttention(message.conversationId, 'running', 'Resuming the run...');
        if (runInfo) {
          await streamRunForConversation(runInfo, false, resumeResult.streamAfterId);
        } else {
          addLocalSystemMessage('Action saved. Refreshing stream state...');
        }
      } catch (error) {
        console.error('Failed to submit interrupt action', error);
        setInterruptErrorByMessageId((prev) => ({
          ...prev,
          [messageKey]: error instanceof Error ? error.message : 'Failed to submit interrupt action.',
        }));
      } finally {
        setInterruptSubmittingByMessageId((prev) => ({ ...prev, [messageKey]: false }));
      }
    },
    [
      activeConversationPersona,
      addLocalSystemMessage,
      findRunIdForMessage,
      getInterruptKind,
      handleClarificationResponse,
      handleInterruptDecision,
      interruptActionFieldKey,
      interruptInputByMessageId,
      rebuildRunInfoForMessage,
      selectedPersona,
      selectedWorkspace?.id,
      clearPendingInterruptForRun,
      markRunStreamLaunching,
      registerActiveRun,
      setConversationAttention,
      submitInterruptWithRetry,
      streamRunForConversation,
      toggleInterruptSelectedChoice,
    ],
  );

  const prepareInterruptAction = useCallback((
    _message: ConversationMessage,
    action: RenderableInterruptAction,
    pendingInterrupt?: ConversationMessageMetadata['pendingInterrupt'],
  ) => {
    if (action.source === 'approval' && action.legacyDecision === 'edit' && isPlanApprovalInterrupt(pendingInterrupt)) {
      openPlanApprovalEditor(pendingInterrupt);
    }
  }, [isPlanApprovalInterrupt, openPlanApprovalEditor]);

  useEffect(() => {
    if (!activeConversationId) {
      return;
    }
    if (conversationStreaming[activeConversationId]) {
      return;
    }
    const activeRun = getActiveRunForConversation(activeConversationId);
    if (activeRun) {
      if (resumeAttemptedRef.current.has(activeRun.runId)) {
        return;
      }
      if (resumeInFlightRef.current.has(activeRun.runId)) {
        return;
      }
      resumeInFlightRef.current.add(activeRun.runId);
      resumeAttemptedRef.current.add(activeRun.runId);
      if (STREAM_DEBUG_ENABLED) {
        console.debug('[WorkspacePage] resume run', {
          runId: activeRun.runId,
          conversationId: activeConversationId,
        });
      }
      getRunStatus(activeRun.runId)
        .then((status) => {
          const persistedMessage = findAgentMessageForRun(
            activeRun.conversationId,
            activeRun.placeholderId,
            activeRun.turnId
          );
          const needsRecovery = isAgentMessageEmpty(persistedMessage);
          if (status.status === 'running' || status.status === 'queued') {
            const shouldReplayFromStart = needsRecovery || !activeRun.lastStreamId;
            if (STREAM_DEBUG_ENABLED) {
              console.debug('[WorkspacePage] resume stream', {
                runId: activeRun.runId,
                replayFromStart: shouldReplayFromStart,
                lastStreamId: activeRun.lastStreamId,
              });
            }
            setConversationAttention(activeRun.conversationId, 'running', 'Resuming the latest run...');
            streamRunForConversation(
              activeRun,
              shouldReplayFromStart,
              shouldReplayFromStart ? undefined : activeRun.lastStreamId,
            )
              .catch((error) => {
                console.error('Failed to resume agent stream', error);
                removeActiveRun(activeRun.runId);
              })
              .finally(() => {
                resumeInFlightRef.current.delete(activeRun.runId);
              });
          } else if (status.status === 'awaiting_approval') {
            applyRunStatusToConversation(activeRun, status);
            void syncRunStateToConversation(
              { ...activeRun, status: 'awaiting_approval' },
              'awaiting_approval',
              status.pendingInterrupt,
            );
            setConversationAttention(
              activeRun.conversationId,
              'awaiting_approval',
              status.pendingInterrupt?.title || status.pendingInterrupt?.description || 'Waiting for your input.',
            );
            resumeInFlightRef.current.delete(activeRun.runId);
          } else if (needsRecovery) {
            streamRunForConversation({ ...activeRun, status: status.status }, true)
              .catch((error) => {
                console.error('Failed to recover agent stream', error);
                removeActiveRun(activeRun.runId);
              })
              .finally(() => {
                resumeInFlightRef.current.delete(activeRun.runId);
              });
          } else {
            void reconcileAgentProgress(
              { ...activeRun, status: status.status },
              status.status,
              {
                metadataOverride: {
                  pendingInterrupt: undefined,
                },
              },
            ).catch((error) => {
              console.error('Failed to persist settled run state', error);
            });
            resumeInFlightRef.current.delete(activeRun.runId);
            const staleMessage = findAgentMessageForRun(
              activeRun.conversationId,
              activeRun.placeholderId,
              activeRun.turnId
            );
            if (
              staleMessage &&
              staleMessage.sender === 'agent' &&
              !staleMessage.text &&
              !staleMessage.thinkingText &&
              !staleMessage.toolEvents?.length
            ) {
              updateMessagesForConversation(activeRun.conversationId, (prev) =>
                prev.filter((message) => message.id !== staleMessage.id)
              );
              agentMessageBufferRef.current.delete(staleMessage.id);
            } else {
              const normalizedSettledStatus = normalizeRunStatus(status.status);
              void syncRunStateToConversation(
                { ...activeRun, status: normalizedSettledStatus },
                normalizedSettledStatus,
              );
            }
            setConversationAttention(
              activeRun.conversationId,
              normalizeRunStatus(status.status),
              status.status === 'completed'
                ? 'The latest run completed.'
                : status.status === 'cancelled'
                  ? 'The latest run was stopped.'
                  : 'The latest run failed.',
            );
            removeActiveRun(activeRun.runId);
          }
        })
        .catch((error) => {
          console.error('Failed to resume run status', error);
          resumeInFlightRef.current.delete(activeRun.runId);
          void reconcileAgentProgress(
            { ...activeRun, status: 'failed' },
            'failed',
            {
              metadataOverride: {
                pendingInterrupt: undefined,
              },
            },
          ).catch((persistError) => {
            console.error('Failed to persist stale run failure state', persistError);
          });
          const staleMessage = findAgentMessageForRun(
            activeRun.conversationId,
            activeRun.placeholderId,
            activeRun.turnId
          );
          if (
            staleMessage &&
            staleMessage.sender === 'agent' &&
            !staleMessage.text &&
            !staleMessage.thinkingText &&
            !staleMessage.toolEvents?.length
          ) {
            updateMessagesForConversation(activeRun.conversationId, (prev) =>
              prev.filter((message) => message.id !== staleMessage.id)
            );
            agentMessageBufferRef.current.delete(staleMessage.id);
          }
          removeActiveRun(activeRun.runId);
        });
    }
  }, [
    activeConversationId,
    applyRunStatusToConversation,
    conversationStreaming,
    ensureAgentPlaceholder,
    findAgentMessageForRun,
    getActiveRunForConversation,
    isAgentMessageEmpty,
    reconcileAgentProgress,
    removeActiveRun,
    setConversationAttention,
    syncRunStateToConversation,
    streamRunForConversation,
    updateMessagesForConversation,
  ]);

  useEffect(() => {
    if (!activeConversationId) {
      return;
    }
    const currentMessages = conversationMessages[activeConversationId] || [];
    const candidates = currentMessages
      .filter((message) => (
        message.sender === 'agent' &&
        message.metadata?.runId &&
        (message.metadata.status === 'running' || message.metadata.status === 'awaiting_approval')
      ))
      .map((message) => {
        const metadata = message.metadata as ConversationMessageMetadata;
        return {
          message,
          runId: metadata.runId as string,
          signature: JSON.stringify({
            status: metadata.status,
            gateId:
              metadata.pendingInterrupt?.interactionRequest?.gateId ||
              metadata.pendingInterrupt?.displayPayload?.gateId ||
              null,
            interruptId: metadata.pendingInterrupt?.interruptId || null,
          }),
        };
      });
    if (!candidates.length) {
      return;
    }
    let cancelled = false;
    candidates.forEach(({ message, runId, signature }) => {
      if (lastReconciledRunStatusRef.current[runId] === signature) {
        return;
      }
      lastReconciledRunStatusRef.current[runId] = signature;
      void getRunStatus(runId)
        .then((status) => {
          if (cancelled) {
            return;
          }
          const nextSignature = JSON.stringify({
            status: status.status,
            gateId:
              status.pendingInterrupt?.interactionRequest?.gateId ||
              status.pendingInterrupt?.displayPayload?.gateId ||
              null,
            interruptId: status.pendingInterrupt?.interruptId || null,
          });
          lastReconciledRunStatusRef.current[runId] = nextSignature;
          const runInfo: ActiveRunInfo = activeRunsRef.current[runId] || {
            runId,
            conversationId: message.conversationId,
            workspaceId: selectedWorkspace?.id || '',
            persona: normalizePersonaName(activeConversationPersona || selectedPersona || DEFAULT_PERSONA_NAME),
            turnId: message.turnId || generateTurnId(),
            placeholderId: message.id,
            status: status.status,
          };
          applyRunStatusToConversation(runInfo, status);
        })
        .catch((error) => {
          console.error('Failed to reconcile run status', { runId, error });
          delete lastReconciledRunStatusRef.current[runId];
        });
    });
    return () => {
      cancelled = true;
    };
  }, [
    activeConversationId,
    activeConversationPersona,
    applyRunStatusToConversation,
    conversationMessages,
    selectedPersona,
    selectedWorkspace?.id,
  ]);

  const handleRerunMessage = async (
    messageId: ConversationMessage['id'],
    options?: RerunMessageOptions,
  ) => {
    if (!selectedWorkspace || !isUsableWorkspaceId(selectedWorkspace.id) || !activeConversationId) {
      addLocalSystemMessage('Please select a workspace and conversation before rerunning messages.');
      return;
    }

    const persona = normalizePersonaName(activeConversationPersona || selectedPersona || DEFAULT_PERSONA_NAME);

    const conversationId = activeConversationId;
    const currentMessages = [...getConversationMessagesSnapshot(conversationId)];
    const targetIndex = currentMessages.findIndex((message) => message.id === messageId);
    if (targetIndex === -1) {
      addLocalSystemMessage('Could not find that message to rerun.');
      return;
    }
    const targetMessage = currentMessages[targetIndex];
    if (targetMessage.sender !== 'user') {
      addLocalSystemMessage('Only your own messages can be rerun.');
      return;
    }
    const trimmed = (options?.replacementText ?? targetMessage.text ?? '').trim();
    if (!trimmed) {
      addLocalSystemMessage('Cannot rerun an empty message.');
      return;
    }
    const directive = parseSlashDirective(trimmed);
    if (directive.kind === 'pet') {
      handlePetDirective(directive);
      return;
    }
    if (directive.kind === 'skill') {
      if (!directive.skillId) {
        addLocalSystemMessage('Use /skill <skill-id>. Example: /skill sales prep me for tomorrow\'s call.');
        return;
      }
      if (!availableSkillMap.has(directive.skillId.toLowerCase())) {
        addLocalSystemMessage(`Skill "${directive.skillId}" is not available in this workspace.`);
        return;
      }
    }
    if (directive.kind === 'mcp') {
      if (!directive.serverId || !directive.prompt) {
        addLocalSystemMessage('Use /mcp <server-id> <task>. Example: /mcp google-workspace search my inbox for BMMB.');
        return;
      }
      if (!availableMcpServerMap.has(directive.serverId.toLowerCase())) {
        addLocalSystemMessage(`MCP server "${directive.serverId}" is not configured.`);
        return;
      }
    }
    if (!options?.skipConfirm) {
      setPendingRerunConfirmation({ messageId, options });
      return;
    }

    const targetMessageId = Number(targetMessage.id);
    if (!Number.isFinite(targetMessageId)) {
      addLocalSystemMessage('This message is not saved yet, so it cannot be redone.');
      return;
    }

    stopRequestedRef.current = false;
    const targetTurnId = targetMessage.turnId || generateTurnId();
    let effectiveTargetMessage = targetMessage;

    if (options?.replacementText !== undefined) {
      if (!targetMessage.turnId) {
        addLocalSystemMessage('This message cannot be edited for retry because it is missing a turn id.');
        return;
      }
      try {
        const updatedMessage = await appendConversationMessage(conversationId, 'user', trimmed, {
          turnId: targetTurnId,
          replaceExisting: true,
          metadata: targetMessage.metadata as ConversationMessageMetadata | undefined,
        });
        effectiveTargetMessage = mergeMessageMetadata(updatedMessage);
      } catch (error) {
        console.error('Failed to update message for retry', error);
        addLocalSystemMessage('Failed to update your message for retry. Please try again.');
        return;
      }
    }

    cancelStreamForConversation(conversationId);

    try {
      await truncateConversationMessages(conversationId, targetMessageId);
    } catch (error) {
      console.error('Failed to truncate conversation messages', error);
      addLocalSystemMessage('Failed to clear messages for redo. Please try again.');
      return;
    }

    const removedMessages = currentMessages.slice(targetIndex + 1);
    const historyMessages = [
      ...currentMessages.slice(0, targetIndex),
      effectiveTargetMessage,
    ];
    const historyPayload = mapMessagesToAgentHistory(historyMessages);

    if (removedMessages.length) {
      const removedIds = new Set(removedMessages.map((message) => message.id));
      removedIds.forEach((id) => agentMessageBufferRef.current.delete(id));
      agentChunkBufferRef.current.delete(conversationId);
      setExpandedToolMessages((prev) => {
        if (!prev.size) return prev;
        const next = new Set(prev);
        removedIds.forEach((id) => next.delete(id));
        return next;
      });
      setCopiedMessageId((prev) => (prev && removedIds.has(prev) ? null : prev));
    }

    updateMessagesForConversation(conversationId, () => historyMessages);
    lastUserMessageMapRef.current[conversationId] = trimmed;

    try {
      const agentPrompt = buildAgentPromptFromDirective(directive);
      const workspaceId = selectedWorkspace.id;
      const { runId } = await startAgentRun(
        workspaceId,
        conversationId,
        persona,
        agentPrompt,
        historyPayload.length ? historyPayload : undefined,
        effectiveTargetMessage.turnId || targetTurnId,
        { forceReset: true }
      );
      const placeholderId = `agent-${runId}`;
      ensureAgentPlaceholder(conversationId, placeholderId, targetTurnId, true);
      agentMessageBufferRef.current.set(placeholderId, '');
      const runInfo: ActiveRunInfo = {
        runId,
        conversationId,
        workspaceId,
        persona,
        turnId: targetTurnId,
        placeholderId,
        status: 'running',
      };
      markRunStreamLaunching(runId);
      registerActiveRun(runInfo);
      setConversationAttention(conversationId, 'running', 'Queued the latest run...');
      await streamRunForConversation(runInfo, true);
      await reconcileAgentProgress(runInfo);
      await refreshConversationHistory(workspaceId);
    } catch (error) {
      console.error('Failed to rerun agent response', error);
      addLocalSystemMessage('Rerun failed. Please try again.');
    }
  };

  const handleSendMessage = async (workspaceOverride?: Workspace | null) => {
    if (sendLockRef.current || isDriveImporting) {
      return;
    }
    const trimmed = chatMessage.trim();
    const localAttachments = chatAttachments.filter(
      (attachment): attachment is Extract<ChatComposerAttachment, { source: 'local' }> => attachment.source === 'local',
    );
    const driveAttachments = chatAttachments.filter(
      (attachment): attachment is Extract<ChatComposerAttachment, { source: 'drive' }> => attachment.source === 'drive',
    );
    const hasAttachments = chatAttachments.length > 0;
    const hasLocalAttachments = localAttachments.length > 0;
    if (!trimmed && !hasAttachments) return;
    sendLockRef.current = true;

    try {
      stopRequestedRef.current = false;
      const directive = parseSlashDirective(trimmed);
      const mentionedFiles = findMentionedFiles(trimmed);
      const mentionedKnowledge = findMentionedKnowledge(trimmed);
      const mentionedKnowledgeBases = findMentionedKnowledgeBases(trimmed);

      if (directive.kind === 'pet') {
        if (hasAttachments) {
          addLocalSystemMessage('Remove attachments before using /pet on or /pet off.');
          return;
        }
        setChatMessage('');
        closeMention();
        closeCommand();
        handlePetDirective(directive);
        return;
      }

      if (directive.kind === 'skill') {
        if (hasLocalAttachments) {
          addLocalSystemMessage('Attachments are not supported with /skill yet. Please upload files to the workspace first and reference them in your request.');
          return;
        }
        if (!directive.skillId) {
          addLocalSystemMessage('Use /skill <skill-id>. Example: /skill sales draft follow-up from today\'s call.');
          return;
        }
        if (!availableSkillMap.has(directive.skillId.toLowerCase())) {
          addLocalSystemMessage(`Skill "${directive.skillId}" is not available.`);
          return;
        }
      }
      if (directive.kind === 'mcp') {
        if (hasLocalAttachments) {
          addLocalSystemMessage('Attachments are not supported with /mcp yet. Please upload files to the workspace first if needed.');
          return;
        }
        if (!directive.serverId || !directive.prompt) {
          addLocalSystemMessage('Use /mcp <server-id> <task>. Example: /mcp google-workspace search my inbox for BMMB.');
          return;
        }
        if (!availableMcpServerMap.has(directive.serverId.toLowerCase())) {
          addLocalSystemMessage(`MCP server "${directive.serverId}" is not configured.`);
          return;
        }
      }
      const activeWorkspace = isUsableWorkspaceId(workspaceOverride?.id)
        ? workspaceOverride
        : isUsableWorkspaceId(selectedWorkspace?.id)
          ? selectedWorkspace
          : null;
      if (!activeWorkspace) {
        addLocalSystemMessage('Please select a workspace before chatting with an agent.');
        return;
      }

      const workspaceId = activeWorkspace.id;
      const persona = normalizePersonaName(activeConversationPersona || selectedPersona || DEFAULT_PERSONA_NAME);
      const attachmentSummary = hasAttachments ? `Attachments: ${summarizeComposerAttachments(chatAttachments)}` : '';
      const messageContent = hasAttachments
        ? `${trimmed}${trimmed ? '\n\n' : ''}[${attachmentSummary}]`
        : trimmed;
      const agentPromptBase = withActiveSlideContext(
        buildAgentPromptFromDirective(directive) || messageContent,
        isSlideDeck && !isEditMode && activeFile && !isDraftWorkspaceFile(activeFile)
          ? normalizeWorkspaceRelativePath(activeFile.name) : undefined,
      );
      const conversationId = await ensureConversation(activeWorkspace);
      if (!conversationId) {
        addLocalSystemMessage('Unable to start a conversation right now.');
        return;
      }

      cancelStreamForConversation(conversationId);
      lastUserMessageMapRef.current[conversationId] = messageContent;
      setChatMessage('');
      setChatAttachments((prev) => {
        prev.forEach(revokeLocalAttachmentPreview);
        return [];
      });
      setIsDrivePickerOpen(false);
      closeMention();
      closeCommand();

      const pendingTurnId = generateTurnId();
      let resolvedTurnId = pendingTurnId;
      let userMessageRecord: ConversationMessage | null = null;
      try {
        const createdMessage = await appendConversationMessage(conversationId, 'user', messageContent, {
          turnId: pendingTurnId,
        });
        const normalizedMessage = mergeMessageMetadata(createdMessage);
        userMessageRecord = normalizedMessage;
        resolvedTurnId = normalizedMessage.turnId || pendingTurnId;
        upsertConversationMessage(conversationId, normalizedMessage);
        await refreshConversationHistory(workspaceId);
      } catch (error) {
        console.error('Failed to send user message', error);
        addLocalSystemMessage('Failed to send your message. Please try again.');
        return;
      }
      if (!userMessageRecord) {
        addLocalSystemMessage('Failed to record your message. Please try again.');
        return;
      }

      let currentTurnFileIds: number[] | undefined;
      let taggedFiles: string[] | undefined;
      let taggedFileRefs: TaggedFileRef[] | undefined;

      if (hasAttachments) {
        setIsDriveImporting(true);
        try {
          const uploadedFiles: WorkspaceFile[] = [];
          for (const attachment of localAttachments) {
            uploadedFiles.push(await createFile(workspaceId, attachment.file));
            markPrivateWorkspaceChanged(workspaceId);
          }
          if (driveAttachments.length) {
            const imported = await importGoogleDriveFiles(
              workspaceId,
              driveAttachments.map((attachment) => attachment.driveItem.id),
            );
            markPrivateWorkspaceChanged(workspaceId);
            if (Array.isArray(imported?.files)) {
              uploadedFiles.push(...imported.files);
            }
          }
          if (uploadedFiles.length && selectedWorkspaceIdRef.current === workspaceId) {
            await loadFilesForWorkspace(workspaceId);
          }
          taggedFiles = uploadedFiles
            .map((file) => String(file.name || '').trim())
            .filter(Boolean);
          taggedFileRefs = uploadedFiles
            .map(toTaggedFileRef)
            .filter((value): value is TaggedFileRef => value !== null);
          currentTurnFileIds = uploadedFiles
            .filter(supportsNativeTurnAttachment)
            .map((file) => toNumericFileId(file.id))
            .filter((value): value is number => value !== null);
          userMessageRecord = await persistUserMessageMetadata(conversationId, userMessageRecord, {
            ...((userMessageRecord.metadata as ConversationMessageMetadata | undefined) || {}),
            taggedFiles,
            taggedFileRefs,
          });
        } catch (error) {
          console.error('Failed to upload attachments', error);
          const message = error instanceof Error ? error.message : 'Failed to upload attachments.';
          await persistUserMessageMetadata(conversationId, userMessageRecord, {
            ...((userMessageRecord.metadata as ConversationMessageMetadata | undefined) || {}),
          }).catch((persistError) => {
            console.error('Failed to persist attachment upload failure', persistError);
          });
          addLocalSystemMessage(message);
          return;
        } finally {
          setIsDriveImporting(false);
        }
      }

      if (mentionedFiles.length) {
        taggedFiles = Array.from(new Set([
          ...(taggedFiles || []),
          ...mentionedFiles.map((file) => file.name).filter(Boolean),
        ]));
        const taggedRefsById = new Map(
          (taggedFileRefs || []).map((ref) => [ref.fileId, ref] as const),
        );
        mentionedFiles
          .map(toTaggedFileRef)
          .filter((value): value is TaggedFileRef => value !== null)
          .forEach((ref) => taggedRefsById.set(ref.fileId, ref));
        taggedFileRefs = Array.from(taggedRefsById.values());
        const mentionedMultimodalIds = mentionedFiles
          .filter(supportsNativeTurnAttachment)
          .map((file) => toNumericFileId(file.id))
          .filter((value): value is number => value !== null);
        currentTurnFileIds = Array.from(new Set([
          ...(currentTurnFileIds || []),
          ...mentionedMultimodalIds,
        ]));
      }

      if (mentionedFiles.length || mentionedKnowledge.length) {
        try {
          userMessageRecord = await persistUserMessageMetadata(conversationId, userMessageRecord, {
            ...((userMessageRecord.metadata as ConversationMessageMetadata | undefined) || {}),
            taggedFiles,
            taggedFileRefs,
            knowledgeRefs: mentionedKnowledge,
          });
        } catch (error) {
          console.error('Failed to persist mentioned context', error);
        }
      }

      const preparedMessages = getConversationMessagesSnapshot(conversationId);
      const historyPayload = mapMessagesToAgentHistory(preparedMessages);

      const continuationCtx = getImplicitContinuationContext(preparedMessages);
      let agentPromptBase2 = agentPromptBase;
      if (continuationCtx.shouldContinue && agentPromptBase2) {
        agentPromptBase2 = buildContinuationPrompt(
          agentPromptBase2,
          continuationCtx.skillId,
          continuationCtx.prompt,
        );
        for (let i = historyPayload.length - 1; i >= 0; i--) {
          if (historyPayload[i].role === 'user') {
            historyPayload[i] = { ...historyPayload[i], content: agentPromptBase2 };
            break;
          }
        }
      }

      const attachmentPrompt = taggedFiles?.length
        ? `Inspect these original workspace files as primary context: ${taggedFiles.join(', ')}`
        : '';
      const knowledgePrompt = mentionedKnowledge.length
        ? [
            'Use these published OKF knowledge bundles as context:',
            ...mentionedKnowledge.map((item) => `- ${item.title} (Knowledge ID ${item.id})`),
            'Navigate them with knowledge_read and knowledge_search. Read index.md first, then only the relevant concept files.',
          ].join('\n')
        : '';
      const knowledgeBasePrompt = mentionedKnowledgeBases.length
        ? [
            'Use these published knowledge bases as context (each expands to its member documents):',
            ...mentionedKnowledgeBases.map((kb) => `- ${kb.name}`),
            'Navigate them with knowledge_read and knowledge_search.',
          ].join('\n')
        : '';
      const contextPrompt = [attachmentPrompt, knowledgePrompt, knowledgeBasePrompt].filter(Boolean).join('\n\n');
      const agentPrompt = contextPrompt
        ? `${agentPromptBase2}${agentPromptBase2 ? '\n\n' : ''}${contextPrompt}`
        : agentPromptBase2;
      const useInternetSearch = internetSearchEnabled;

      try {
        await launchPreparedAgentRun({
          workspaceId,
          persona,
          conversationId,
          turnId: resolvedTurnId,
          prompt: agentPrompt,
          historyPayload,
          currentTurnFileIds,
          taggedFiles,
          taggedFileRefs,
          knowledgeRefs: mentionedKnowledge.map((item) => ({ id: item.id })),
          knowledgeBaseIds: mentionedKnowledgeBases.map((kb) => kb.id),
          internetSearchEnabled: useInternetSearch,
          calendarEventRef: calendarAgentRef.current,
          calendarSourceId: calendarAgentSourceRef.current,
        });
      } catch (error) {
        console.error('Failed to start agent run', error);
        addLocalSystemMessage('Failed to start agent run. Please try again.');
      }
    } finally {
      setIsDriveImporting(false);
      sendLockRef.current = false;
    }
  };

  const handleLandingSendMessage = async () => {
    const trimmed = chatMessage.trim();
    if (!trimmed && !chatAttachments.length) {
      return;
    }
    const workspace = selectedWorkspace || await handleCreateWorkspace({
      stayOnLanding: true,
      rename: false,
      name: deriveWorkspaceNameFromPrompt(trimmed),
    });
    if (!workspace) {
      addLocalSystemMessage('Unable to create a workspace right now. Please try again.');
      return;
    }
    setIsLandingPageVisible(false);
    setIsAgentPaneVisible(true);
    setIsAgentPaneFullScreen(false);
    await handleSendMessage(workspace);
  };

  const handleChatInputChange = (event: React.ChangeEvent<HTMLTextAreaElement>) => {
    const value = event.target.value;
    setChatMessage(value);
    updateAutocompleteState(value, event.target.selectionStart ?? value.length);
  };

  const handleChatInputSelectionChange = (
    event: React.SyntheticEvent<HTMLTextAreaElement>
  ) => {
    const target = event.currentTarget;
    updateAutocompleteState(target.value, target.selectionStart ?? target.value.length);
  };

  const handleChatInputKeyUp = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (
      (isMentionOpen || isCommandOpen) &&
      (event.key === 'ArrowDown' || event.key === 'ArrowUp')
    ) {
      // Skip mention state recalculation when navigating suggestions
      return;
    }
    const target = event.currentTarget;
    updateAutocompleteState(target.value, target.selectionStart ?? target.value.length);
  };

  const promptSuggestion = (!isLandingPageVisible || isMobileViewport)
    && !chatMessage && !chatAttachments.length && !composerTags.length
    && !isDriveImporting && !isMentionOpen && !isCommandOpen ? generatedPromptSuggestion : '';
  const handleChooseComposerPrompt = (prompt: string) => {
    setChatMessage(prompt);
    closeMention();
    closeCommand();
    requestAnimationFrame(() => {
      chatInputRef.current?.focus();
      chatInputRef.current?.setSelectionRange(prompt.length, prompt.length);
    });
  };
  const handleAcceptPromptSuggestion = () => {
    if (promptSuggestion) handleChooseComposerPrompt(promptSuggestion);
  };

  const handleChatInputKeyDown = (
    event: React.KeyboardEvent<HTMLTextAreaElement>,
    options?: { sendOnEnter?: boolean },
  ) => {
    if (promptSuggestion && event.key === 'Tab' && !event.shiftKey && !event.altKey
      && !event.ctrlKey && !event.metaKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      handleAcceptPromptSuggestion();
      return;
    }
    const shouldSendOnEnter = options?.sendOnEnter ?? true;
    if (isCommandOpen) {
      if (event.key === 'ArrowDown' && commandSuggestions.length) {
        event.preventDefault();
        setCommandSelectedIndex((prev) => (prev + 1) % commandSuggestions.length);
        return;
      }
      if (event.key === 'ArrowUp' && commandSuggestions.length) {
        event.preventDefault();
        setCommandSelectedIndex((prev) =>
          (prev - 1 + commandSuggestions.length) % commandSuggestions.length
        );
        return;
      }
      if ((event.key === 'Enter' && !event.shiftKey) || event.key === 'Tab') {
        if (commandSuggestions.length) {
          event.preventDefault();
          handleSelectCommand(commandSuggestions[commandSelectedIndex]);
          return;
        }
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        closeCommand();
        return;
      }
    }

    if (isMentionOpen) {
      if (event.key === 'ArrowDown' && mentionSuggestions.length) {
        event.preventDefault();
        setMentionSelectedIndex((prev) => (prev + 1) % mentionSuggestions.length);
        return;
      }
      if (event.key === 'ArrowUp' && mentionSuggestions.length) {
        event.preventDefault();
        setMentionSelectedIndex((prev) =>
          (prev - 1 + mentionSuggestions.length) % mentionSuggestions.length
        );
        return;
      }
      if ((event.key === 'Enter' && !event.shiftKey) || event.key === 'Tab') {
        if (mentionSuggestions.length) {
          event.preventDefault();
          handleSelectMention(mentionSuggestions[mentionSelectedIndex]);
          return;
        }
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        closeMention();
        return;
      }
    }

    if (shouldSendOnEnter && event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      handleSendMessage();
    }
  };

  const handleNewChat = async () => {
    calendarAgentRef.current = undefined;
    calendarAgentSourceRef.current = undefined;
    cancelStreamForConversation(activeConversationId);
    if (!selectedWorkspace) {
      addLocalSystemMessage('Please select a workspace before starting a conversation.');
      return;
    }
    const workspaceId = selectedWorkspace.id;
    try {
      const persona = normalizePersonaName(selectedPersona || DEFAULT_PERSONA_NAME);
      const conversation = await createConversationApi(workspaceId, persona);
      setActiveConversationId(conversation.id);
      setActiveConversationPersona(normalizePersonaName(conversation.persona));
      setSelectedPersona(normalizePersonaName(conversation.persona));
      setConversationMessages((prev) => ({ ...prev, [conversation.id]: [] }));
      setStreamingForConversation(conversation.id, false);
      setChatMessage('');
      closeMention();
      closeCommand();
      await refreshConversationHistory(workspaceId);
    } catch (error) {
      console.error('Failed to start new conversation', error);
      addLocalSystemMessage('Unable to start a new conversation right now.');
    }
  };

  const handleDeleteWorkspace = async (id: string) => {
    const target = workspaces.find((workspace) => workspace.id === id);
    try {
      await trashWorkspace(id);
      if (target) setTrashedWorkspace(target);
      if (selectedWorkspace?.id === id) {
        resetWorkspaceArtifactState();
        setSelectedWorkspace(null);
        setIsLandingPageVisible(true);
      }
      await refreshWorkspaceList();
    } catch (error) {
      addLocalSystemMessage(error instanceof Error ? error.message : 'Failed to move workspace to trash.');
    }
  };

  const handleWorkspaceLifecycle = useCallback(async (
    workspace: Workspace,
    action: WorkspaceLifecycleAction,
  ) => {
    const confirmation = action === 'unshare'
      ? `Unshare "${workspace.name}"? Existing private drafts will be detached and must reconnect explicitly.`
      : action === 'leave'
          ? `Leave "${workspace.name}"? You will lose access to this Shared workspace.`
          : null;
    if (confirmation && !window.confirm(confirmation)) return;

    const wasSelected = selectedWorkspaceIdRef.current === workspace.id;
    setLifecycleBusyWorkspaceId(workspace.id);
    try {
      const result = action === 'unshare'
        ? await unshareWorkspace(workspace.id)
        : action === 'reshare'
          ? await reshareWorkspace(workspace.id)
          : action === 'trash'
            ? await trashWorkspace(workspace.id)
            : action === 'restore'
              ? await restoreWorkspace(workspace.id)
              : action === 'reconnect'
                ? await reconnectWorkspace(workspace.id)
                : await leaveWorkspace(workspace.id);
      if (action === 'trash' || action === 'leave') {
        if (wasSelected) {
          cancelStreamForConversation(activeConversationId);
          resetWorkspaceArtifactState();
          setSelectedWorkspace(null);
          setIsLandingPageVisible(true);
        }
      }
      const refreshed = await refreshWorkspaceList();
      if (action === 'trash') setTrashedWorkspace(workspace);
      const updatedWorkspace = result.workspace
        ? hydrateWorkspace(result.workspace)
        : refreshed.find((candidate) => candidate.id === workspace.id);
      if (wasSelected && (action === 'trash' || action === 'leave')) {
        setSelectedWorkspace(null);
      }

      if (action === 'reconnect' && result.sync?.status === 'review_needed') {
        const reviewWorkspace = {
          ...(updatedWorkspace || workspace),
          publicationStatus: 'review_needed' as const,
        };
        setDraftSyncWorkspace(reviewWorkspace);
        setDraftSyncConflicts(result.sync.conflicts || []);
        addLocalSystemMessage(
          `${workspace.name} was reconnected, but its changes need review before they can be synced.`,
        );
      }
    } catch (error) {
      const conflicts = error instanceof WorkspaceApiError
        ? extractSyncConflicts(error.details) as PublicationConflict[]
        : [];
      if (action === 'reconnect' && conflicts.length) {
        const reviewWorkspace = { ...workspace, publicationStatus: 'review_needed' as const };
        setWorkspaces((current) => current.map((candidate) => candidate.id === workspace.id
          ? reviewWorkspace
          : candidate));
        setSelectedWorkspace((current) => current?.id === workspace.id ? reviewWorkspace : current);
        setDraftSyncWorkspace(reviewWorkspace);
        setDraftSyncConflicts(conflicts);
        addLocalSystemMessage(
          `${workspace.name} could not reconnect automatically because both drafts changed. Review the conflicts first.`,
        );
        return;
      }
      addLocalSystemMessage(
        error instanceof Error
          ? error.message
          : `Failed to ${WORKSPACE_LIFECYCLE_ACTION_LABELS[action].toLowerCase()} ${workspace.name}.`,
      );
    } finally {
      setLifecycleBusyWorkspaceId((current) => current === workspace.id ? null : current);
    }
  }, [
    activeConversationId,
    addLocalSystemMessage,
    cancelStreamForConversation,
    refreshWorkspaceList,
    resetWorkspaceArtifactState,
  ]);

  const handleManageTeamAccess = useCallback((workspace: Workspace) => {
    if (workspace.visibility === 'team') setShareWorkspace(workspace);
  }, []);

  const handleUpdateFile = useCallback(async (
    targetFile: WorkspaceFile | null,
    content: string,
  ): Promise<boolean> => {
    if (!selectedWorkspace || !targetFile || isBinaryOfficeDocument(targetFile.name, targetFile.mimeType)) return false;
    if (isPublishedMode) {
      // Published versions are immutable; never write through the snapshot view.
      addLocalSystemMessage(
        'Locked versions are immutable. Return to the Working version to make changes.',
      );
      return false;
    }

    try {
      if (isDraftWorkspaceFile(targetFile)) {
        const createdFile = await createTextFile(selectedWorkspace.id, {
          name: targetFile.name,
          content,
          mimeType: targetFile.mimeType || 'text/markdown',
        });
        markPrivateWorkspaceChanged(selectedWorkspace.id);
        setFiles((prev) => {
          const withoutDraft = prev.filter((file) => String(file.id) !== String(targetFile.id));
          return [createdFile, ...withoutDraft];
        });
        const hydratedCreatedFile = {
          ...createdFile,
          content,
        };
        setSelectedFile(hydratedCreatedFile);
        setSelectedFileDetails(hydratedCreatedFile);
      } else {
        const updated = await updateFileContent(
          selectedWorkspace.id,
          Number(targetFile.id),
          content,
          targetFile.version,
        );
        markPrivateWorkspaceChanged(selectedWorkspace.id);
        setFiles((prev) => prev.map((file) => (
          String(file.id) === String(targetFile.id) ? { ...file, ...updated, content } : file
        )));
        setSelectedFile((prev) => (prev ? { ...prev, ...updated, content } : prev));
        setSelectedFileDetails((prev) => (prev ? { ...prev, ...updated, content } : prev));
        if (updated.staleOverwrite) {
          addLocalSystemMessage(
            `Your save to ${targetFile.name} replaced a newer revision. The previous revision remains recoverable.`,
          );
        }
      }
      lastAutoSavedContentRef.current = content;
      return true;
    } catch (error) {
      console.error('Failed to update file:', error);
      return false;
    }
  }, [addLocalSystemMessage, isPublishedMode, markPrivateWorkspaceChanged, selectedWorkspace]);

  const runTrackedWorkspaceSave = useCallback((
    targetFile: WorkspaceFile | null,
    content: string,
  ): Promise<boolean> => {
    setFileSaveStatus('saving');
    // Keep automatic and explicit saves in order so a slower earlier request
    // cannot overwrite the latest edit.
    const previousSave = pendingAutoSaveRef.current;
    const pendingSave = (async () => {
      if (previousSave) await previousSave;
      return handleUpdateFile(targetFile, content);
    })();
    pendingAutoSaveRef.current = pendingSave;
    void pendingSave.then((saved) => {
      if (pendingAutoSaveRef.current === pendingSave) {
        pendingAutoSaveRef.current = null;
        setFileSaveStatus(saved ? 'saved' : 'error');
      }
    });
    return pendingSave;
  }, [handleUpdateFile]);

  useEffect(() => {
    if (!isEditMode || !selectedWorkspace || !selectedFile || isDraftWorkspaceFile(selectedFile) || isBinaryOfficeDocument(selectedFile.name, selectedFile.mimeType)) return;

    if (autoSaveTimerRef.current) {
      window.clearTimeout(autoSaveTimerRef.current);
    }

    autoSaveTimerRef.current = window.setTimeout(async () => {
      if (fileContent === lastAutoSavedContentRef.current) {
        return;
      }
      await runTrackedWorkspaceSave(selectedFile, fileContent);
    }, 2000);

    return () => {
      if (autoSaveTimerRef.current) {
        window.clearTimeout(autoSaveTimerRef.current);
      }
    };
  }, [fileContent, isEditMode, selectedFile, selectedWorkspace, runTrackedWorkspaceSave]);

  const flushPendingWorkspaceSave = useCallback(async (workspaceId: string) => {
    if (
      selectedWorkspace?.id !== workspaceId
      || !selectedFile
      || !isEditMode
    ) {
      return;
    }
    if (/\.docx$/i.test(selectedFile.name)) {
      if (nativeDocxRef.current) await nativeDocxRef.current.save();
      return;
    }
    if (autoSaveTimerRef.current) {
      window.clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    if (pendingAutoSaveRef.current) {
      await pendingAutoSaveRef.current;
    }
    if (
      !isDraftWorkspaceFile(selectedFile)
      && fileContent === lastAutoSavedContentRef.current
    ) {
      return;
    }
    const saved = await runTrackedWorkspaceSave(selectedFile, fileContent);
    if (!saved) {
      throw new Error('Save the current file before publishing.');
    }
  }, [fileContent, isEditMode, runTrackedWorkspaceSave, selectedFile, selectedWorkspace?.id]);

  const requireSlideIdle = () => {
    if (!canMutateContent || !selectedWorkspace || !activeFile || isEditMode || isDraftWorkspaceFile(activeFile)) {
      throw new Error('Open a saved slide deck in Preview before changing its style.');
    }
    if (sendLockRef.current || isDriveImporting || pendingAutoSaveRef.current || Object.values(activeRunsRef.current).some(run => run.workspaceId === selectedWorkspace.id)) {
      throw new Error('Finish or cancel the current agent run before changing slide styles.');
    }
    return { workspace: selectedWorkspace, file: activeFile, selection: `${selectedWorkspace.id}:${activeFile.id}` };
  };

  const handleGenerateSlideStyle = async (style: SlideStyle): Promise<StyleDraft> => {
    const { workspace, file, selection } = requireSlideIdle();
    sendLockRef.current = true;
    setIsAgentPaneVisible(true);
    try {
      const source = await getFileContent(workspace.id, file.id);
      if (source.content !== fileContent || !Number.isInteger(source.version) || source.version < 1) {
        throw new Error('The deck has changed or is still loading. Reopen it before generating a style preview.');
      }
      // File.path is the storage/object-store locator, not the workspace-relative name.
      const sourcePath = normalizeWorkspaceRelativePath(file.name);
      const outputPath = stylePreviewPath(sourcePath, crypto.randomUUID());
      const prompt = buildStylePreviewPrompt(sourcePath, outputPath, style);
      const conversationId = await ensureConversation(workspace);
      if (!conversationId) throw new Error('Unable to open the agent conversation. Please try again.');
      const turnId = generateTurnId();
      const visibleRequest = `Preview ${style.name} on @${sourcePath}. Keep the original deck unchanged until I apply the style.`;
      const message = mergeMessageMetadata(await appendConversationMessage(conversationId, 'user', visibleRequest, { turnId, metadata: { taggedFiles: [sourcePath] } }));
      upsertConversationMessage(conversationId, message);
      lastUserMessageMapRef.current[conversationId] = prompt;
      stopRequestedRef.current = false;
      await launchPreparedAgentRun({
        workspaceId: workspace.id, conversationId, turnId,
        persona: normalizePersonaName(activeConversationPersona || selectedPersona || DEFAULT_PERSONA_NAME),
        prompt, historyPayload: mapMessagesToAgentHistory(getConversationMessagesSnapshot(conversationId)),
        taggedFiles: [sourcePath],
      });
      if (slideSelectionRef.current !== selection) throw new Error('The open deck changed. Open the original deck to start a new preview.');
      const updatedFiles: WorkspaceFile[] = await getFiles(workspace.id);
      const output = updatedFiles.find(candidate => normalizeWorkspaceRelativePath(candidate.name) === outputPath);
      if (!output) throw new Error('The agent has not delivered a preview. Check chat for errors or required input, then retry.');
      const result = await getFileContent(workspace.id, output.id);
      if (!isHtmlSlideDeck('deck.html', String(result.content || ''))) throw new Error('The agent output is not a slide deck. Ask it to finish the preview in chat, then retry.');
      const parser = new DOMParser();
      const countSlides = (html: string) => parser.parseFromString(html, 'text/html').querySelectorAll('.slide').length;
      if (!countSlides(source.content) || countSlides(result.content) !== countSlides(source.content)) {
        throw new Error('The preview changed the slide count. Ask the agent to preserve every slide, then retry. Nothing has been applied.');
      }
      const base = { content: source.content as string, version: source.version as number };
      assertUnchangedDeck(base, await getFileContent(workspace.id, file.id));
      return { content: result.content, path: outputPath, base };
    } finally { sendLockRef.current = false; }
  };

  const handleCommitSlideStyle = async (content: string, base: DeckRevision): Promise<DeckRevision> => {
    const { workspace, file, selection } = requireSlideIdle();
    sendLockRef.current = true;
    try {
      if (fileContent !== base.content) throw new Error('The open deck changed. Generate a fresh preview before applying.');
      assertUnchangedDeck(base, await getFileContent(workspace.id, file.id));
      if (slideSelectionRef.current !== selection) throw new Error('The open deck changed. Nothing was applied.');
      const updated = await updateFileContent(workspace.id, Number(file.id), content, base.version, true);
      markPrivateWorkspaceChanged(workspace.id);
      if (selectedWorkspaceIdRef.current === workspace.id) {
        setFiles(prev => prev.map(item => String(item.id) === String(file.id) ? { ...item, ...updated, content } : item));
      }
      if (slideSelectionRef.current === selection) {
        setFileContent(content);
        lastAutoSavedContentRef.current = content;
        setSelectedFile(prev => prev?.id === file.id ? { ...prev, ...updated, content } : prev);
        setSelectedFileDetails(prev => prev?.id === file.id ? { ...prev, ...updated, content } : prev);
      }
      addLocalSystemMessage(`Saved a style revision to ${file.name}. The existing deck and its version history are preserved.`);
      return { content, version: updated.version };
    } finally { sendLockRef.current = false; }
  };

  useEffect(() => {
    const browse = (event: Event) => {
      const detail = (event as CustomEvent<BrowseSlideStylesRequest>).detail;
      if (detail?.workspaceId !== selectedWorkspace?.id) return;
      if (typeof detail?.onSelect !== 'function') return;
      setSlideStyleChoice(detail);
      setIsEditMode(false);
      setOpenSlideStylesToken(value => value + 1);
      setMobileSurface('canvas');
    };
    window.addEventListener('lumo:browse-slide-styles', browse);
    return () => window.removeEventListener('lumo:browse-slide-styles', browse);
  }, [selectedWorkspace?.id, isSlideDeck, addLocalSystemMessage]);

  const activeSlideStyleChoice = slideStyleChoice?.workspaceId === selectedWorkspace?.id ? slideStyleChoice : null;
  useEffect(() => { setSlideStyleChoice(null); }, [selectedWorkspace?.id, activeConversationId]);
  useEffect(() => {
    if (!hasPendingInterruptMessage && !isStreaming) setSlideStyleChoice(null);
  }, [hasPendingInterruptMessage, isStreaming]);
  const slideStyleCanvas = (isSlideDeck || activeSlideStyleChoice) && !isEditMode && selectedWorkspace ? (
    <Suspense fallback={canvasLoadingFallback}>
      <SlideStyleBrowser key={`${selectedWorkspace.id}:${activeFile?.id || 'library'}:${activeSlideStyleChoice?.interactionId || ''}`} workspaceId={selectedWorkspace.id}
        sourcePath={isSlideDeck && activeFile ? normalizeWorkspaceRelativePath(activeFile.name) : ''} colorMode={colorMode}
        openStylesToken={openSlideStylesToken}
        disabledReason={!canMutateContent ? 'Read-only deck. Open its Working version to apply a style.' : isStreaming || (!activeSlideStyleChoice && hasPendingInterruptMessage) ? 'Finish the current agent task before generating or applying a style.' : undefined}
        onChooseStyle={activeSlideStyleChoice ? async style => {
          await activeSlideStyleChoice.onSelect(style);
          setSlideStyleChoice(null);
          setIsAgentPaneVisible(true);
        } : undefined}
        onGenerate={handleGenerateSlideStyle} onCommit={handleCommitSlideStyle}>
        <div className="h-full w-full overflow-auto"><div className="h-full origin-top-left" style={{ transform: `scale(${canvasZoom})`, width: `${100 / canvasZoom}%`, minHeight: `${100 / canvasZoom}%` }}>
          <UIBlockRenderer blocks={canvasBlocks} workspaceId={selectedWorkspace.id} className="h-full w-full" />
        </div></div>
      </SlideStyleBrowser>
    </Suspense>
  ) : null;

  const handleBulkDelete = async () => {
    if (!selectedWorkspace) return;
    if (selectedFiles.size === 0) {
      return;
    }
    setWorkspaceFileDialog({
      kind: 'bulk-delete',
      fileIds: Array.from(selectedFiles),
      fileCount: selectedFiles.size,
      busy: false,
    });
  };

  const handleFileSelect = (fileId: string) => {
    const newSelectedFiles = new Set(selectedFiles);
    if (newSelectedFiles.has(fileId)) {
      newSelectedFiles.delete(fileId);
    } else {
      newSelectedFiles.add(fileId);
    }
    setSelectedFiles(newSelectedFiles);
  };

  const handleSelectAllFiles = () => {
    const visibleFileIds = visibleFiles.map((file) => String(file.id));
    setSelectedFiles((currentSelection) => {
      const areAllVisibleFilesSelected = visibleFileIds.length > 0
        && visibleFileIds.every((fileId) => currentSelection.has(fileId));
      return areAllVisibleFilesSelected ? new Set() : new Set(visibleFileIds);
    });
  };

  const handleCreateFolder = async () => {
    if (!selectedWorkspace) {
      return;
    }
    setWorkspaceFileDialog({ kind: 'create-folder', value: '', busy: false });
  };

  const handleCloseWorkspaceFileDialog = () => {
    if (workspaceFileDialog?.busy) {
      return;
    }
    setWorkspaceFileDialog(null);
  };

  const handleWorkspaceFileDialogValueChange = (value: string) => {
    setWorkspaceFileDialog((current) =>
      current?.kind === 'create-folder' || current?.kind === 'rename-folder' || current?.kind === 'rename-file'
        ? { ...current, value, error: undefined }
        : current,
    );
  };

  const handleConfirmWorkspaceFileDialog = async () => {
    if (!selectedWorkspace || !workspaceFileDialog || workspaceFileDialog.busy) {
      return;
    }

    const currentDialog = workspaceFileDialog;
    setWorkspaceFileDialog({ ...currentDialog, busy: true, error: undefined });

    try {
      if (currentDialog.kind === 'create-folder') {
        const normalizedFolder = normalizeWorkspaceFolderPath(currentDialog.value.trim());
        if (!normalizedFolder) {
          setWorkspaceFileDialog({ ...currentDialog, busy: false, error: 'Enter a folder name.' });
          return;
        }

        const created = await createFolder(selectedWorkspace.id, normalizedFolder);
        markPrivateWorkspaceChanged(selectedWorkspace.id);
        const createdPath = typeof created?.path === 'string' ? created.path : normalizedFolder;
        setFolderPaths((prev) => addFolderPath(prev, createdPath));
        setWorkspaceFileDialog(null);
        return;
      }

      if (currentDialog.kind === 'rename-folder') {
        const proposedName = currentDialog.value.trim();
        const normalizedName = normalizeWorkspaceFolderPath(proposedName);
        if (!normalizedName) {
          setWorkspaceFileDialog({ ...currentDialog, busy: false, error: 'Enter a folder name.' });
          return;
        }
        if (normalizedName.split('/').length !== 1) {
          setWorkspaceFileDialog({ ...currentDialog, busy: false, error: 'Folder name cannot contain slashes.' });
          return;
        }
        if (normalizedName === currentDialog.folder.name) {
          setWorkspaceFileDialog(null);
          return;
        }

        const sourceFolder = currentDialog.folder.path;
        const parentFolder = getWorkspaceParentFolderPath(sourceFolder);
        const destinationFolder = parentFolder ? `${parentFolder}/${normalizedName}` : normalizedName;
        const renamed = await renameFolder(selectedWorkspace.id, sourceFolder, normalizedName);
        markPrivateWorkspaceChanged(selectedWorkspace.id);
        const updatedFiles = Array.isArray(renamed?.files) ? renamed.files as WorkspaceFile[] : [];
        const updatedFilesById = new Map(updatedFiles.map((file) => [String(file.id), file]));
        const renameFilePath = (file: WorkspaceFile): WorkspaceFile => {
          const serverFile = updatedFilesById.get(String(file.id));
          if (serverFile) {
            return { ...file, ...serverFile, content: serverFile.content ?? file.content };
          }
          const fileName = file.name || '';
          const nextName = replaceFolderPathPrefix(fileName, sourceFolder, destinationFolder);
          return nextName === fileName ? file : { ...file, name: nextName };
        };

        setFiles((prev) => prev.map(renameFilePath));
        setSelectedFile((prev) => (prev ? renameFilePath(prev) : prev));
        setSelectedFileDetails((prev) => (prev ? renameFilePath(prev) : prev));
        setFolderPaths((prev) => Array.from(new Set(
          prev.map((path) => replaceFolderPathPrefix(path, sourceFolder, destinationFolder)),
        )).sort((left, right) => left.localeCompare(right, undefined, { numeric: true, sensitivity: 'base' })));
        setSelectedDashboardPath((prev) => (prev ? replaceFolderPathPrefix(prev, sourceFolder, destinationFolder) : prev));
        setWorkspaceFileDialog(null);
        return;
      }

      if (currentDialog.kind === 'rename-file') {
        const proposedName = currentDialog.value.trim();
        if (!proposedName) {
          setWorkspaceFileDialog({ ...currentDialog, busy: false, error: 'Enter a file name.' });
          return;
        }
        if (proposedName === currentDialog.file.name) {
          setWorkspaceFileDialog(null);
          return;
        }

        const updated = await renameFile(selectedWorkspace.id, currentDialog.file.id, { name: proposedName });
        markPrivateWorkspaceChanged(selectedWorkspace.id);
        applyWorkspaceFileUpdate(currentDialog.file.name, updated);
        setWorkspaceFileDialog(null);
        return;
      }

      if (currentDialog.kind === 'delete-file') {
        const { file } = currentDialog;
        await deleteFile(selectedWorkspace.id, file.id);
        markPrivateWorkspaceChanged(selectedWorkspace.id);
        setFiles((prev) => prev.filter((item) => item.id !== file.id));
        setSelectedFiles((prev) => {
          const next = new Set(prev);
          next.delete(file.id);
          return next;
        });
        if (selectedFile?.id === file.id) {
          setSelectedFile(null);
          setSelectedFileDetails(null);
          setFileContent('');
        }
        setWorkspaceFileDialog(null);
        return;
      }

      if (currentDialog.kind === 'delete-folder') {
        const { folder } = currentDialog;
        const prefix = `${folder.path}/`;
        const folderPrefix = `${folder.path}/`;
        const filesInFolder = files.filter((file) => {
          const name = file.name || '';
          return name === folder.path || name.startsWith(prefix);
        });

        await deleteFolder(selectedWorkspace.id, folder.path);
        markPrivateWorkspaceChanged(selectedWorkspace.id);

        const deletedIds = new Set(filesInFolder.map((file) => file.id));
        setFiles((prev) =>
          prev.filter((file) => {
            const name = file.name || '';
            return name !== folder.path && !name.startsWith(prefix);
          }),
        );
        setFolderPaths((prev) => prev.filter((path) => path !== folder.path && !path.startsWith(folderPrefix)));
        setSelectedFiles((prev) => {
          const next = new Set(prev);
          for (const fileId of deletedIds) {
            next.delete(fileId);
          }
          return next;
        });
        if (selectedFile) {
          const selectedName = selectedFile.name || '';
          if (selectedName === folder.path || selectedName.startsWith(prefix)) {
            setSelectedFile(null);
            setSelectedFileDetails(null);
            setFileContent('');
          }
        }
        setWorkspaceFileDialog(null);
        return;
      }

      const fileIdsToDelete = new Set(currentDialog.fileIds);
      for (const fileId of fileIdsToDelete) {
        if (String(fileId).startsWith('draft:')) {
          continue;
        }
        await deleteFile(selectedWorkspace.id, fileId);
        markPrivateWorkspaceChanged(selectedWorkspace.id);
      }
      setFiles((prevFiles) => prevFiles.filter((file) => !fileIdsToDelete.has(file.id)));
      setSelectedFiles(new Set());
      if (selectedFile && fileIdsToDelete.has(selectedFile.id)) {
        setSelectedFile(null);
        setSelectedFileDetails(null);
        setFileContent('');
      }
      setWorkspaceFileDialog(null);
    } catch (error) {
      console.error('Workspace file action failed:', error);
      setWorkspaceFileDialog({
        ...currentDialog,
        busy: false,
        error: error instanceof Error ? error.message : 'Action failed. Please try again.',
      });
    }
  };

  const uploadWorkspaceFiles = async (
    filesToUpload: File[],
    getDestinationPath?: (file: File) => string | undefined,
  ) => {
    if (!selectedWorkspace || filesToUpload.length === 0) {
      return;
    }

    const workspaceId = selectedWorkspace.id;
    const uploads = filesToUpload.map(file => {
      const destinationPath = getDestinationPath?.(file);
      return { file, path: destinationPath || (!getDestinationPath ? file.name : '') };
    });
    const result = await uploadWorkspaceBatch(
      workspaceId,
      {
        files: uploads.filter(item => item.path),
        folders: [],
        failures: uploads
          .filter(item => !item.path)
          .map(item => ({ path: item.file.name, message: 'Missing destination path' })),
      },
      { createFile, createFolder },
    );
    const uploadedCount = result.uploadedFiles;
    const failures = result.failures.map(item => `${item.path}: ${item.message}`);
    if (uploadedCount > 0) markPrivateWorkspaceChanged(workspaceId);

    if (uploadedCount > 0 && selectedWorkspaceIdRef.current === workspaceId) {
      await loadFilesForWorkspace(workspaceId);
    }

    if (failures.length > 0) {
      const shownFailures = failures.slice(0, 3).join('; ');
      const remainingCount = failures.length - 3;
      const suffix = remainingCount > 0 ? `; and ${remainingCount} more` : '';
      addLocalSystemMessage(
        uploadedCount > 0
          ? `Uploaded ${uploadedCount} file${uploadedCount === 1 ? '' : 's'}, but ${failures.length} failed: ${shownFailures}${suffix}`
          : `Upload failed for ${failures.length} file${failures.length === 1 ? '' : 's'}: ${shownFailures}${suffix}`,
      );
    }
  };

  const handleFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const filesToUpload = event.target.files ? Array.from(event.target.files) : [];
    event.target.value = '';
    await uploadWorkspaceFiles(filesToUpload);
  };

  const handleFolderUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const filesToUpload = event.target.files ? Array.from(event.target.files) : [];
    event.target.value = '';
    await uploadWorkspaceFiles(filesToUpload, getUploadRelativePath);
  };

  const handleOpenLocalAttachmentPicker = () => {
    attachmentInputRef.current?.click();
  };

  const handleChatAttachmentChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    if (!event.target.files) return;
    const selected = Array.from(event.target.files);
    setChatAttachments((prev) => [
      ...prev,
      ...selected.map(createLocalComposerAttachment),
    ]);
    event.target.value = '';
  };

  const handleChatInputPaste = (event: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(event.clipboardData?.items ?? []);
    const imageFiles = items
      .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
      .map((item) => item.getAsFile())
      .filter((file): file is File => Boolean(file));
    if (!imageFiles.length) {
      return;
    }
    event.preventDefault();
    const timestamp = Date.now();
    setChatAttachments((prev) => [
      ...prev,
      ...imageFiles.map((file, index) => {
        const extension = file.type.split('/')[1] || 'png';
        const namedFile = file.name
          ? file
          : new File([file], `pasted-image-${timestamp}-${index + 1}.${extension}`, { type: file.type });
        return createLocalComposerAttachment(namedFile);
      }),
    ]);
  };

  const handleOpenDrivePicker = () => {
    if (!selectedWorkspace) {
      addLocalSystemMessage('Please select a workspace before importing Google Drive files.');
      return;
    }
    setIsDrivePickerOpen(true);
  };

  const handleDrivePickerConfirm = async (items: GoogleDrivePickerItem[]) => {
    if (!items.length) {
      setIsDrivePickerOpen(false);
      return;
    }
    const workspaceId = selectedWorkspace?.id;
    if (!workspaceId) {
      setIsDrivePickerOpen(false);
      addLocalSystemMessage('Please select a workspace before importing Google Drive files.');
      return;
    }

    const existingDriveIds = new Set(
      chatAttachmentsRef.current
        .filter((attachment): attachment is Extract<ChatComposerAttachment, { source: 'drive' }> => attachment.source === 'drive')
        .map((attachment) => attachment.driveItem.id),
    );
    const pendingAttachments = items
      .filter((item) => !existingDriveIds.has(item.id))
      .map(createDriveComposerAttachment);
    const pendingDriveIds = new Set(items.map((item) => item.id));

    if (pendingAttachments.length) {
      setChatAttachments((prev) => [...prev, ...pendingAttachments]);
    }
    setIsDrivePickerOpen(false);

    try {
      setIsDriveImporting(true);
      const imported = await importGoogleDriveFiles(workspaceId, items.map((item) => item.id));
      markPrivateWorkspaceChanged(workspaceId);
      const importedFiles = Array.isArray(imported.files) ? imported.files : [];
      if (importedFiles.length && selectedWorkspaceIdRef.current === workspaceId) {
        await loadFilesForWorkspace(workspaceId);
      }
    } catch (error) {
      console.error('Failed to import Google Drive files:', error);
      setChatAttachments((prev) =>
        prev.filter(
          (attachment) => attachment.source !== 'drive' || !pendingDriveIds.has(attachment.driveItem.id),
        ),
      );
      addLocalSystemMessage(error instanceof Error ? error.message : 'Failed to import Google Drive files.');
    } finally {
      setIsDriveImporting(false);
    }
  };

  const handleRemoveChatAttachment = (index: number) => {
    setChatAttachments((prev) => {
      const removed = prev[index];
      if (removed) {
        revokeLocalAttachmentPreview(removed);
      }
      return prev.filter((_, idx) => idx !== index);
    });
  };

  const handleInsertSlashTrigger = () => {
    const input = chatInputRef.current;
    const cursorStart = input?.selectionStart ?? chatMessage.length;
    const cursorEnd = input?.selectionEnd ?? cursorStart;
    const before = chatMessage.slice(0, cursorStart);
    const after = chatMessage.slice(cursorEnd);
    const nextValue = `${before}/${after}`;
    setChatMessage(nextValue);
    closeMention();
    requestAnimationFrame(() => {
      const cursorPosition = before.length + 1;
      if (input) {
        input.focus();
        input.setSelectionRange(cursorPosition, cursorPosition);
      }
      updateCommandState(nextValue, cursorPosition);
    });
  };

  const handleInsertKnowledgeTrigger = () => {
    const input = chatInputRef.current;
    const cursorStart = input?.selectionStart ?? chatMessage.length;
    const cursorEnd = input?.selectionEnd ?? cursorStart;
    const before = chatMessage.slice(0, cursorStart);
    const after = chatMessage.slice(cursorEnd);
    const prefix = before.length > 0 && !/\s$/.test(before) ? ' ' : '';
    const trigger = `${prefix}@knowledge:`;
    const nextValue = `${before}${trigger}${after}`;
    setChatMessage(nextValue);
    closeCommand();
    requestAnimationFrame(() => {
      const cursorPosition = before.length + trigger.length;
      if (input) {
        input.focus();
        input.setSelectionRange(cursorPosition, cursorPosition);
      }
      updateMentionState(nextValue, cursorPosition);
    });
  };

  const handleLumoPrompt = useCallback((prompt: string) => {
    if (!isAgentPaneVisible) {
      setIsAgentPaneVisible(true);
    }
    setChatMessage(prompt);
    closeMention();
    closeCommand();
    requestAnimationFrame(() => {
      chatInputRef.current?.focus();
      chatInputRef.current?.setSelectionRange(prompt.length, prompt.length);
      updateCommandState(prompt, prompt.length);
    });
  }, [closeCommand, closeMention, isAgentPaneVisible, updateCommandState]);

  const handleAnnotationChat = (prompt: string) => {
    setAnnotationChatFocusKey(key => key + 1);
    handleLumoPrompt(chatMessage.trim() ? `${chatMessage}\n\n${prompt}` : prompt);
    setMobileSurface('chat');
  };

  const officeDocumentContext = {
    canEdit: canMutateContent,
    onAgentChat: handleAnnotationChat,
    onSaved: (file: WorkspaceFile) => {
      const workspaceId = selectedWorkspace?.id;
      if (!workspaceId) return;
      markPrivateWorkspaceChanged(workspaceId);
      if (selectedWorkspaceIdRef.current !== workspaceId) return;
      setFiles(previous => previous.map(item => String(item.id) === String(file.id) ? { ...item, ...file } : item));
      if (slideSelectionRef.current !== `${workspaceId}:${file.id}`) return;
      const content = file.content || '';
      setFileContent(content);
      lastAutoSavedContentRef.current = content;
      setSelectedFile(previous => previous && String(previous.id) === String(file.id) ? { ...previous, ...file } : previous);
      setSelectedFileDetails(previous => previous && String(previous.id) === String(file.id) ? { ...previous, ...file } : previous);
    },
  };

  const toggleFileEditing = async (editing: boolean) => {
    const selection = slideSelectionRef.current;
    if (!editing && isNativeDocx && nativeDocxRef.current) {
      try { await nativeDocxRef.current.save(); } catch { return; }
    }
    if (selection !== slideSelectionRef.current) return;
    setIsEditMode(editing);
  };

  const saveActiveFile = () => {
    if (isNativeDocx) { void nativeDocxRef.current?.save().catch(() => {}); }
    else if (selectedFile) void runTrackedWorkspaceSave(selectedFile, fileContent);
  };

  const handleMobileSelectFile = (file: WorkspaceFile) => {
    setShowMeeting(false);
    setSelectedDashboardPath(null);
    setIsCalendarCanvas(false);
    setSelectedFile(file);
    setSelectedFileDetails(null);
    setFileContent('');
    setIsEditMode(shouldForceEditMode(file.name));
    setCanvasZoom(1);
    setMobileSurface('canvas');
    setIsMobileWorkspaceSheetOpen(false);
  };

  const handleMobileSelectDashboard = (dashboardPath: string) => {
    handleDashboardFolderSelect(dashboardPath);
    setMobileSurface('canvas');
    setIsMobileWorkspaceSheetOpen(false);
  };

  const handleMobileSendMessage = () => {
    if (isLandingPageVisible) {
      void handleLandingSendMessage();
      return;
    }
    void handleSendMessage();
  };

  const openMeeting = async () => {
    setIsFileActionMenuOpen(false);
    setIsMobileWorkspaceSheetOpen(false);
    const origin = meetingSession?.workspace ?? selectedWorkspace;
    if (!origin || (!meetingSession && !canRecordMeeting)) return;
    if (selectedWorkspace && isEditMode) {
      try {
        if (canvasDirty || pendingAutoSaveRef.current) await flushPendingWorkspaceSave(selectedWorkspace.id);
      } catch {
        addLocalSystemMessage('Save the current document before opening the meeting recorder.');
        return;
      }
      if (selectedWorkspaceIdRef.current !== selectedWorkspace.id) return;
      setIsEditMode(false);
    }
    if (selectedWorkspace?.id !== origin.id || isPublishedMode) {
      handleSelectWorkspace(workspaces.find(item => item.id === origin.id) ?? origin);
    }
    setMeetingSession(current => current ?? { workspace: origin });
    setShowMeeting(true);
    setIsLandingPageVisible(false);
    setIsAgentPaneFullScreen(false);
    setIsCalendarCanvas(false);
    setMobileSurface('canvas');
  };

  const addMeetingFile = (workspaceId: string, file: WorkspaceFile) => {
    markPrivateWorkspaceChanged(workspaceId);
    if (selectedWorkspaceIdRef.current !== workspaceId) return;
    setFiles(prev => [file, ...prev.filter(item => String(item.id) !== String(file.id))]);
  };
  const recordingView = selectedWorkspace && selectedFile?.sourceProvider === 'meeting' && selectedFile.sourceExternalId && !isPublishedMode
    ? <Suspense fallback={<p>Opening recording…</p>}><MeetingRecordingView key={selectedFile.sourceExternalId}
        workspace={selectedWorkspace.id} file={selectedFile} editable={canRecordMeeting}
        onSaved={file => addMeetingFile(selectedWorkspace.id, file)} /></Suspense> : null;
  const meetingCanvas = showMeeting && meetingSession && meetingSession.workspace.id === selectedWorkspace?.id && !isPublishedMode && !isAgentPaneFullScreen
    ? <div ref={attachMeetingSlot} className="min-h-0 flex-1 overflow-auto" /> : !isCalendarCanvas && !selectedDashboardPath ? recordingView : null;
  const meetingActionLabel = meetingSession ? 'Return to meeting transcript' : 'Transcribe recording';
  const mobileCanvasView = meetingCanvas ? meetingCanvas : isCalendarCanvas ? <div className="calendar-canvas-slot" ref={setCalendarCanvasTarget} /> : (
    <div className={`flex min-h-0 flex-1 flex-col overflow-hidden ${isDarkMode ? 'bg-[#0e1728]' : 'bg-slate-50'}`}>
      <div className={`flex shrink-0 items-center justify-between border-b px-4 py-3 ${
        isDarkMode ? 'border-slate-800 bg-[#08111f]' : 'border-slate-200 bg-white'
      }`}>
        <div className="min-w-0">
          <p className={`text-[10px] font-semibold uppercase tracking-normal ${
            isDarkMode ? 'text-slate-500' : 'text-slate-500'
          }`}>
            Artifact canvas
          </p>
          <h2 className={`truncate text-base font-semibold ${isDarkMode ? 'text-slate-100' : 'text-slate-900'}`}>
            {canvasTitle}
          </h2>
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
          <div ref={setAnnotationToolbarTarget} className="flex items-center" />
          {isNativeDocx && canMutateContent && !isPublishedMode && <>
            <ToggleButton label="Edit file" icon={<Edit size={16}/>} size="sm" isPressed={isEditMode} isDisabled={nativeDocxState.saving || !/^\d+$/.test(selectedFile?.id || '')} onPressedChange={value => { void toggleFileEditing(value); }} />
            {isEditMode && <Button label={nativeDocxState.saving ? 'Saving…' : 'Save'} variant="primary" size="sm" isDisabled={!nativeDocxState.dirty || nativeDocxState.saving} onClick={saveActiveFile} />}
          </>}
          {!isEditMode ? (
            <>
              <button
                type="button"
                onClick={handleCanvasZoomOut}
                disabled={!canZoomOutCanvas}
                className={`inline-flex h-9 w-9 items-center justify-center rounded-xl disabled:opacity-40 ${
                  isDarkMode ? 'text-slate-300 hover:bg-slate-800' : 'text-slate-600 hover:bg-slate-100'
                }`}
                aria-label="Zoom out canvas"
              >
                <Minus size={16} />
              </button>
              <button
                type="button"
                onClick={handleCanvasZoomReset}
                className={`inline-flex h-9 min-w-12 items-center justify-center rounded-xl px-2 text-xs font-semibold ${
                  isDarkMode ? 'text-slate-300 hover:bg-slate-800' : 'text-slate-600 hover:bg-slate-100'
                }`}
                aria-label="Reset canvas zoom"
              >
                {Math.round(canvasZoom * 100)}%
              </button>
              <button
                type="button"
                onClick={handleCanvasZoomIn}
                disabled={!canZoomInCanvas}
                className={`inline-flex h-9 w-9 items-center justify-center rounded-xl disabled:opacity-40 ${
                  isDarkMode ? 'text-slate-300 hover:bg-slate-800' : 'text-slate-600 hover:bg-slate-100'
                }`}
                aria-label="Zoom in canvas"
              >
                <Plus size={16} />
              </button>
            </>
          ) : null}
        </div>
      </div>
      {privateWorkBanner}
      <div className="min-h-0 flex-1 overflow-hidden">
        <OfficeDocumentContext.Provider value={officeDocumentContext}><CanvasAnnotations toolbarTarget={annotationToolbarTarget} workspace={selectedWorkspace} filePath={isEditMode && isNativeDocx ? undefined : selectedFile?.name} fileId={selectedFile && Number.isFinite(Number(selectedFile.id)) ? Number(selectedFile.id) : undefined} anchorVersionId={(selectedFileDetails && selectedFile && selectedFileDetails.id === selectedFile.id ? selectedFileDetails.currentVersionId : selectedFile?.currentVersionId) || undefined} sourceThreadId={releaseBReady ? activeThreadAssociation?.threadId : undefined} releaseBReady={releaseBReady} canvasDirty={canvasDirty} onAgentChat={handleAnnotationChat}>
        {isEditMode && selectedWorkspace ? (
          <Suspense fallback={editorLoadingFallback}>
            <FileEditor
              file={selectedFileDetails || selectedFile}
              fileContent={fileContent}
              onContentChange={setFileContent}
              nativeDocxRef={nativeDocxRef}
              onNativeDocxStateChange={setNativeDocxState}
              workspaceId={selectedWorkspace.id}
              colorMode={colorMode}
            />
          </Suspense>
        ) : slideStyleCanvas ? slideStyleCanvas : isDashboardCanvas ? (
          selectedWorkspace && resolvedDashboardFolder ? (
            <DashboardCanvas
              workspaceId={selectedWorkspace.id}
              dashboardPath={resolvedDashboardFolder}
            />
          ) : (
            <div className="flex h-full items-center justify-center bg-white text-sm text-slate-500">
              Opening dashboard...
            </div>
          )
        ) : selectedFile ? (
          <div className="h-full overflow-y-auto overflow-x-hidden">
            <div
              className="min-h-full origin-top-left"
              style={{
                transform: `scale(${canvasZoom})`,
                width: `${100 / canvasZoom}%`,
                minHeight: `${100 / canvasZoom}%`,
              }}
            >
              <Suspense fallback={canvasLoadingFallback}>
                <UIBlockRenderer
                  blocks={canvasBlocks}
                  workspaceId={selectedWorkspace?.id}
                  className="min-h-full w-full"
                  emptyState={
                    <div className={`text-center ${isDarkMode ? 'text-slate-500' : 'text-gray-400'}`}>
                      <p>Select a file to view its content</p>
                    </div>
                  }
                />
              </Suspense>
            </div>
          </div>
        ) : (
          <div className={`flex h-full flex-col items-center justify-center px-6 text-center ${
            isDarkMode ? 'bg-[#0e1728] text-slate-400' : 'bg-slate-50 text-slate-500'
          }`}>
            <MobileLumoAvatar size={52} notify={hasPendingInterruptMessage} busy={isStreaming} />
            <p className={`mt-4 text-sm font-semibold ${isDarkMode ? 'text-slate-100' : 'text-slate-900'}`}>
              No canvas selected
            </p>
            <p className="mt-1 max-w-xs text-xs leading-5">
              Open a generated dashboard or select a workspace file from the mobile sheet.
            </p>
          </div>
        )}
        </CanvasAnnotations></OfficeDocumentContext.Provider>
      </div>
      <div className={`shrink-0 border-t p-3 ${isDarkMode ? 'border-slate-800 bg-[#0d1524]' : 'border-slate-200 bg-white'}`}>
        <div className={`flex items-center gap-2 rounded-2xl border px-3 py-2 ${
          isDarkMode ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-slate-50'
        }`}>
          <MobileLumoAvatar size={30} busy={isStreaming} notify={hasPendingInterruptMessage} />
          <button
            type="button"
            onClick={() => {
              setMobileSurface('chat');
              handleLumoPrompt('Revise this artifact for mobile review.');
            }}
            className={`min-w-0 flex-1 text-left text-sm ${isDarkMode ? 'text-slate-300' : 'text-slate-600'}`}
          >
            Ask Lumo about this artifact
          </button>
          <button
            type="button"
            onClick={() => setMobileSurface('chat')}
            className={`rounded-xl px-3 py-2 text-xs font-semibold ${
              isDarkMode ? 'bg-slate-100 text-slate-950' : 'bg-slate-900 text-white'
            }`}
          >
            Chat
          </button>
        </div>
      </div>
    </div>
  );

  const mobileWorkspaceShell = (
    <div className={`flex h-[100dvh] w-screen flex-col overflow-hidden font-sans ${
      isDarkMode ? 'bg-[#020817]' : 'bg-slate-100'
    }`}>
      <header className={`shrink-0 border-b px-4 py-3 ${
        isDarkMode ? 'border-slate-800 bg-[#08111f]' : 'border-slate-200 bg-white'
      }`}>
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setIsMobileWorkspaceSheetOpen(true)}
            className="flex min-w-0 items-center gap-3 text-left"
          >
            <MobileLumoAvatar size={42} busy={isStreaming} notify={hasPendingInterruptMessage} />
            <span className="min-w-0">
              <span className={`block text-sm font-semibold ${isDarkMode ? 'text-slate-100' : 'text-slate-900'}`}>
                Lumo Studio
              </span>
              <span className={`block truncate text-xs font-medium ${isDarkMode ? 'text-slate-500' : 'text-slate-500'}`}>
                {selectedWorkspace?.name || 'New Workspace'}
              </span>
            </span>
          </button>
          <div className="flex shrink-0 items-center gap-2">
            <IconButton label="Open calendar" icon={<CalendarDays size={18} />} variant="ghost" onClick={() => setIsCalendarDrawerOpen(true)} />
            <NotificationCenter placement="below" />
            <button
              type="button"
              onClick={() => {
                void handleNewChat();
                setMobileSurface('chat');
              }}
              className={`inline-flex h-10 w-10 items-center justify-center rounded-xl ${
                isDarkMode ? 'text-slate-300 hover:bg-slate-800' : 'text-slate-600 hover:bg-slate-100'
              }`}
              aria-label="Start new chat"
            >
              <Plus size={18} />
            </button>
            {selectedWorkspace?.visibility === 'team' ? (
              <button
                type="button"
                onClick={() => setCollaborationWorkspace(selectedWorkspace)}
                className={`inline-flex h-10 w-10 items-center justify-center rounded-xl ${
                  isDarkMode ? 'text-slate-300 hover:bg-slate-800' : 'text-slate-600 hover:bg-slate-100'
                }`}
                aria-label="Open notes and annotations"
              >
                <MessageSquare size={18} />
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => setIsMobileWorkspaceSheetOpen(true)}
              className={`inline-flex h-10 w-10 items-center justify-center rounded-xl ${
                isDarkMode ? 'text-slate-300 hover:bg-slate-800' : 'text-slate-600 hover:bg-slate-100'
              }`}
              aria-label="Open workspace files"
            >
              <FileIcon size={18} />
            </button>
          </div>
        </div>
        <div className={`mt-3 grid grid-cols-2 rounded-2xl p-1 ${
          isDarkMode ? 'bg-slate-900' : 'bg-slate-100'
        }`}>
          {(['chat', 'canvas'] as MobileWorkspaceSurface[]).map((surface) => (
            <button
              key={surface}
              type="button"
              onClick={() => setMobileSurface(surface)}
              className={`rounded-xl px-3 py-2 text-sm font-semibold capitalize transition ${
                mobileSurface === surface
                  ? isDarkMode
                    ? 'bg-slate-100 text-slate-950 shadow-sm'
                    : 'bg-white text-slate-900 shadow-sm'
                  : isDarkMode
                    ? 'text-slate-400'
                    : 'text-slate-500'
              }`}
            >
              {surface}
            </button>
          ))}
        </div>
        {selectedWorkspace
          && (
            (
              selectedWorkspace.visibility !== 'team'
              && selectedWorkspace.publicationStatus !== 'detached'
              && !selectedWorkspace.linkedTeamWorkspaceId
            )
            || (
              selectedWorkspace.visibility === 'team'
              && getWorkspaceLifecycleStatus(selectedWorkspace) === 'active'
              && selectedWorkspace.canPublish
              && selectedWorkspace.publicationStatus === 'changes_to_publish'
            )
          ) ? (
            <button
              type="button"
              onClick={() => setPublishWorkspaceTarget(selectedWorkspace)}
              className={`mt-2 w-full rounded-xl px-3 py-2 text-sm font-semibold ${
                isDarkMode
                  ? 'bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
                  : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
              }`}
            >
              {selectedWorkspace.visibility !== 'team'
                ? 'Share workspace'
                : selectedWorkspace.currentPublishedVersionNumber == null
                  ? 'Create first locked version'
                  : 'Lock changes'}
            </button>
          ) : null}
      </header>

      {mobileSurface === 'chat' ? (
        <div className={`flex min-h-0 flex-1 flex-col overflow-hidden ${isDarkMode ? 'bg-[#0d1524]' : 'bg-white'}`}>
          {selectedWorkspace?.visibility === 'team' ? (
            <div className={`border-b px-4 py-2 text-xs ${
              isDarkMode
                ? 'border-sky-900/60 bg-sky-950/40 text-sky-200'
                : 'border-blue-100 bg-blue-50 text-blue-700'
            }`}>
              {isPublishedMode && publishedVersionView
                ? `Shared workspace · ${publishedVersionLabel(publishedVersionView)}`
                : selectedWorkspace.canEdit
                  ? 'Shared workspace · Working version'
                  : 'Shared workspace · View only'}
            </div>
          ) : null}
          <ChatMessageList
            colorMode={colorMode}
            messages={messages}
            isStreaming={isStreaming}
            personaDisplayName={personaDisplayName}
            emptyStateDescription="Ask Lumo to inspect files, generate artifacts, or revise the canvas."
            messageBubbleMaxWidth="min(100%, 40rem)"
            markdownComponents={markdownComponents}
            expandedToolMessages={expandedToolMessages}
            copiedMessageId={copiedMessageId}
            interruptInputByMessageId={interruptInputByMessageId}
            interruptStructuredAnswersByMessageId={interruptStructuredAnswersByMessageId}
            interruptSelectedChoicesByMessageId={interruptSelectedChoicesByMessageId}
            interruptSubmittingByMessageId={interruptSubmittingByMessageId}
            interruptErrorByMessageId={interruptErrorByMessageId}
            interruptFieldKey={interruptFieldKey}
            interruptActionFieldKey={interruptActionFieldKey}
            getInterruptKind={getInterruptKind}
            formatMessageTimestamp={formatMessageTimestamp}
            getInterruptActions={getInterruptActions}
            getPrimaryInterruptAction={getPrimaryInterruptAction}
            isPlanApprovalInterrupt={isPlanApprovalInterrupt}
            setInterruptInputByMessageId={setInterruptInputByMessageId}
            setInterruptStructuredAnswersByMessageId={setInterruptStructuredAnswersByMessageId}
            toggleInterruptSelectedChoice={toggleInterruptSelectedChoice}
            toggleToolActivityVisibility={toggleToolActivityVisibility}
            handleCopyMessageText={handleCopyMessageText}
            handleRerunMessage={handleRerunMessage}
            handleScheduleMessage={(message) => openScheduleDialog(message)}
            handlePrepareInterruptAction={prepareInterruptAction}
            handleInterruptAction={handleInterruptAction}
            workspaceId={selectedWorkspace?.id}
            onInteractionSubmit={handleInteractionSubmit}
          />
          <ChatInputArea
            colorMode={colorMode}
            chatMessage={chatMessage}
            promptSuggestion={promptSuggestion}
            onAcceptPromptSuggestion={handleAcceptPromptSuggestion}
            chatAttachments={chatAttachments}
            placeholder="Ask anything…"
            chatInputRef={chatInputRef}
            attachmentInputRef={attachmentInputRef}
            isStreaming={isStreaming}
            isPreparingAttachments={isDriveImporting}
            personas={personas}
            selectedPersona={normalizePersonaName(activeConversationPersona || selectedPersona || DEFAULT_PERSONA_NAME)}
            internetSearchEnabled={internetSearchEnabled}
            commandTags={composerTags}
            isMentionOpen={isMentionOpen}
            mentionSuggestions={mentionSuggestions}
            mentionSelectedIndex={mentionSelectedIndex}
            isCommandOpen={isCommandOpen}
            commandSuggestions={commandSuggestions}
            commandSelectedIndex={commandSelectedIndex}
            onChatInputChange={handleChatInputChange}
            onChatInputKeyDown={handleChatInputKeyDown}
            onChatInputKeyUp={handleChatInputKeyUp}
            onChatInputSelectionChange={handleChatInputSelectionChange}
            onChatInputPaste={handleChatInputPaste}
            onOpenLocalAttachmentPicker={handleOpenLocalAttachmentPicker}
            onModeChange={(personaName) => {
              handleModeChange({ target: { value: personaName } } as ChangeEvent<HTMLSelectElement>);
            }}
            onInsertKnowledgeTrigger={handleInsertKnowledgeTrigger}
            onToggleInternetSearch={() => setInternetSearchEnabled((prev) => !prev)}
            onInsertSlashTrigger={handleInsertSlashTrigger}
            onStopStreaming={handleStopStreaming}
            onSendMessage={handleMobileSendMessage}
            onChatAttachmentChange={handleChatAttachmentChange}
            onRemoveChatAttachment={handleRemoveChatAttachment}
            onRemoveCommandTag={handleRemoveComposerTag}
            onSelectMention={handleSelectMention}
            onSelectCommand={handleSelectCommand}
          />
        </div>
      ) : (
        mobileCanvasView
      )}

      {isMobileWorkspaceSheetOpen ? (
        <div className="fixed inset-0 z-[1500] flex items-end">
          <button
            type="button"
            aria-label="Close mobile workspace sheet"
            className="absolute inset-0 bg-slate-950/35"
            onClick={() => setIsMobileWorkspaceSheetOpen(false)}
          />
          <div className={`relative z-10 max-h-[82dvh] w-full overflow-hidden rounded-t-[1.5rem] border-t shadow-2xl ${
            isDarkMode ? 'border-slate-700 bg-slate-950 text-slate-100' : 'border-slate-200 bg-white text-slate-900'
          }`}>
            <div className="flex justify-center pt-3">
              <span className={`h-1.5 w-12 rounded-full ${isDarkMode ? 'bg-slate-700' : 'bg-slate-300'}`} />
            </div>
            <div className="flex items-center justify-between px-4 py-3">
              <h2 className="text-base font-semibold">Workspace</h2>
              <button
                type="button"
                onClick={() => setIsMobileWorkspaceSheetOpen(false)}
                className={`rounded-xl px-3 py-2 text-xs font-semibold ${
                  isDarkMode ? 'bg-slate-900 text-slate-300' : 'bg-slate-100 text-slate-600'
                }`}
              >
                Close
              </button>
            </div>
            <div className="max-h-[70dvh] overflow-y-auto px-4 pb-5">
              <Button label="New workspace" onClick={() => { void handleCreateWorkspace(); setIsMobileWorkspaceSheetOpen(false); }} />
              <input aria-label="Search workspaces" placeholder="Search workspaces" value={workspaceSearchQuery} onChange={(event) => setWorkspaceSearchQuery(event.target.value)} className="my-3 w-full rounded-lg border bg-transparent px-3 py-2" />
              <WorkspaceNavigator
                storageKey={`helpudoc.navigator.${authUser?.id || 'anonymous'}`}
                search={workspaceSearchQuery}
                onRefresh={refreshWorkspaceList}
                workspaces={workspaces}
                selectedWorkspace={selectedWorkspace}
                onSelectWorkspace={(workspace) => { handleSelectWorkspace(workspace); setIsMobileWorkspaceSheetOpen(false); setMobileSurface(workspace.visibility === 'team' ? 'canvas' : 'chat'); }}
                onDeleteWorkspace={handleDeleteWorkspace}
                onLifecycleWorkspace={handleWorkspaceLifecycle}
                onPublishWorkspace={setPublishWorkspaceTarget}
                onHistoryWorkspace={setHistoryWorkspaceTarget}
                onWithdrawWorkspace={setWithdrawWorkspaceTarget}
                onManageTeamAccess={handleManageTeamAccess}
                onSyncDraftWorkspace={handleSyncDraftWorkspace}
                onReviewDraftChanges={handleReviewDraftChanges}
                syncingDraftWorkspaceId={syncingDraftWorkspaceId}
                lifecycleBusyWorkspaceId={lifecycleBusyWorkspaceId}
              />

              <section className="mt-5 space-y-2">
                <p className={`text-[10px] font-semibold uppercase tracking-normal ${isDarkMode ? 'text-slate-500' : 'text-slate-500'}`}>
                  Recent
                </p>
                {conversationHistory.slice(0, 5).length ? conversationHistory.slice(0, 5).map((conversation) => (
                  <button
                    key={conversation.id}
                    type="button"
                    onClick={() => {
                      void handleSelectConversationFromHistory(conversation.id);
                      setIsLandingPageVisible(false);
                      setIsMobileWorkspaceSheetOpen(false);
                      setMobileSurface('chat');
                    }}
                    className={`flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left text-sm ${
                      activeConversationId === conversation.id
                        ? isDarkMode ? 'bg-sky-500/15 text-sky-200' : 'bg-blue-50 text-blue-700'
                        : isDarkMode ? 'text-slate-200 hover:bg-slate-900' : 'text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <span className="min-w-0 truncate">{conversation.title || 'Untitled conversation'}</span>
                    {conversationAttentionById[conversation.id]?.status === 'running' ? (
                      <Loader2 size={14} className="shrink-0 animate-spin" />
                    ) : null}
                  </button>
                )) : (
                  <p className={`rounded-xl px-3 py-3 text-sm ${isDarkMode ? 'bg-slate-900 text-slate-500' : 'bg-slate-50 text-slate-500'}`}>
                    No recent conversations yet.
                  </p>
                )}
              </section>

              <section className="mt-5 space-y-2">
                <p className={`text-[10px] font-semibold uppercase tracking-normal ${isDarkMode ? 'text-slate-500' : 'text-slate-500'}`}>
                  Canvas and files
                </p>
                {canRecordMeeting && (
                  <div className="cozy-owl-surface">
                    <Button label={meetingActionLabel} icon={<AudioLines size={16} />} variant="secondary" size="sm" onClick={() => void openMeeting()} />
                  </div>
                )}
                {Object.values(dashboardArtifactsByPath).slice(0, 4).map((artifact) => (
                  <button
                    key={artifact.dashboardPath}
                    type="button"
                    onClick={() => handleMobileSelectDashboard(artifact.dashboardPath)}
                    className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-sm ${
                      isDarkMode ? 'text-slate-200 hover:bg-slate-900' : 'text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                      isDarkMode ? 'bg-slate-900 text-sky-300' : 'bg-sky-50 text-sky-700'
                    }`}>
                      <FileIcon size={15} />
                    </span>
                    <span className="min-w-0 flex-1 truncate">{artifact.title || artifact.dashboardPath}</span>
                    <span className={`shrink-0 text-[10px] font-semibold uppercase ${
                      artifact.status === 'ready'
                        ? isDarkMode ? 'text-emerald-300' : 'text-emerald-600'
                        : isDarkMode ? 'text-amber-300' : 'text-amber-600'
                    }`}>
                      {artifact.status}
                    </span>
                  </button>
                ))}
                {visibleFiles.slice(0, 8).map((file) => (
                  <button
                    key={file.id}
                    type="button"
                    onClick={() => handleMobileSelectFile(file)}
                    className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-sm ${
                      selectedFile?.id === file.id
                        ? isDarkMode ? 'bg-sky-500/15 text-sky-200' : 'bg-blue-50 text-blue-700'
                        : isDarkMode ? 'text-slate-200 hover:bg-slate-900' : 'text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                      isDarkMode ? 'bg-slate-900 text-slate-400' : 'bg-slate-100 text-slate-500'
                    }`}>
                      <FileIcon size={15} />
                    </span>
                    <span className="min-w-0 flex-1 truncate">{file.path || file.name}</span>
                  </button>
                ))}
                {!Object.keys(dashboardArtifactsByPath).length && !visibleFiles.length ? (
                  <p className={`rounded-xl px-3 py-3 text-sm ${isDarkMode ? 'bg-slate-900 text-slate-500' : 'bg-slate-50 text-slate-500'}`}>
                    No files in this workspace yet.
                  </p>
                ) : null}
              </section>
            </div>
          </div>
        </div>
      ) : null}

      <input
        type="file"
        ref={attachmentInputRef}
        className="hidden"
        multiple
        accept="image/*,.pdf,.md,.txt,.doc,.docx"
        onChange={handleChatAttachmentChange}
      />
    </div>
  );

  return (
    <ThemeProvider theme={theme}>
      <Box
        sx={{
          display: 'flex',
          height: '100vh',
          maxHeight: '100vh',
          width: '100vw',
          maxWidth: '100vw',
          overflow: 'hidden',
        }}
      >
        <CssBaseline />
        <Snackbar open={Boolean(trashedWorkspace)} autoHideDuration={8000} onClose={() => setTrashedWorkspace(null)} message={`Moved ${trashedWorkspace?.name || 'workspace'} to trash`} action={<Button label="Undo" onClick={() => { if (trashedWorkspace) void handleWorkspaceLifecycle(trashedWorkspace, 'restore'); setTrashedWorkspace(null); }} />} />
        {isMobileViewport ? (
          mobileWorkspaceShell
        ) : (
          <>

        <ExpandableSidebar
          handleDrawerToggle={handleDrawerToggle}
          isDrawerOpen={drawerOpen}
          onOpenSettings={handleOpenAgentSettings}
          onOpenCalendar={() => setIsCalendarDrawerOpen(true)}
        />
        <CollapsibleDrawer
          open={drawerOpen}
          handleDrawerClose={handleDrawerToggle}
          workspaces={workspaces}
          storageKey={`helpudoc.navigator.${authUser?.id || "anonymous"}`}
          onRefresh={refreshWorkspaceList}
          selectedWorkspace={selectedWorkspace}
          workspaceSearchQuery={workspaceSearchQuery}
          setWorkspaceSearchQuery={setWorkspaceSearchQuery}
          handleDeleteWorkspace={handleDeleteWorkspace}
          onPublishWorkspace={setPublishWorkspaceTarget}
          onHistoryWorkspace={setHistoryWorkspaceTarget}
          onWithdrawWorkspace={setWithdrawWorkspaceTarget}
          onManageTeamAccess={handleManageTeamAccess}
          onSyncDraftWorkspace={handleSyncDraftWorkspace}
          onReviewDraftChanges={handleReviewDraftChanges}
          onLifecycleWorkspace={handleWorkspaceLifecycle}
          syncingDraftWorkspaceId={syncingDraftWorkspaceId}
          lifecycleBusyWorkspaceId={lifecycleBusyWorkspaceId}
          onSelectWorkspace={handleSelectWorkspace}
          onCreateWorkspace={() => {
            void handleCreateWorkspace();
          }}
          onOpenSchedules={() => setIsCalendarDrawerOpen(true)}
          scheduleCount={workspaceSchedules.length}
          onOpenSettings={handleOpenAgentSettings}
          colorMode={colorMode}
          onToggleColorMode={toggleColorMode}
          onSignOut={handleSignOut}
        />
        <Box
          component="main"
          sx={{
            flexGrow: 1,
            p: 2,
            pl: 1,
            height: '100%',
            maxHeight: '100%',
            minHeight: 0,
            overflow: 'hidden',
            display: 'flex',
            flexDirection: 'column',
            transition: (theme) =>
              theme.transitions.create('margin', {
                easing: theme.transitions.easing.sharp,
                duration: theme.transitions.duration.leavingScreen,
              }),
            marginLeft: `-${drawerWidth}px`,
            ...(drawerOpen && {
              transition: (theme) =>
                theme.transitions.create('margin', {
                  easing: theme.transitions.easing.easeOut,
                  duration: theme.transitions.duration.enteringScreen,
                }),
              marginLeft: 0,
            }),
          }}
        >
          <div
            className={`flex font-sans h-full min-h-0 overflow-hidden ${
              isDarkMode ? 'bg-[#020817]' : 'bg-gray-100'
            }`}
            style={{ height: layoutHeight }}
          >
            {isLandingPageVisible ? (
              <div className={`flex min-h-0 flex-1 flex-col overflow-hidden ${
                isDarkMode ? 'bg-[#020817]' : 'bg-slate-50'
              }`}>
                <div className="flex flex-1 items-center justify-center px-6 py-8">
                  <div className="w-full max-w-4xl">
                    <h1 className={`mb-12 text-center text-4xl font-semibold tracking-normal md:text-5xl ${
                      isDarkMode ? 'text-slate-100' : 'text-slate-900'
                    }`}>
                      {landingUserName ? `Hi ${landingUserName}, What are we documenting today?` : 'What are we documenting today?'}
                    </h1>
                    <div className={`relative rounded-[2rem] border shadow-[0_28px_70px_-48px_rgba(15,23,42,0.7)] ${
                      isDarkMode ? 'border-slate-700/80 bg-slate-950/80' : 'border-slate-200 bg-white'
                    }`}>
                      <textarea
                        placeholder="Ask Lumo anything…"
                        value={chatMessage}
                        ref={chatInputRef}
                        onChange={handleChatInputChange}
                        onKeyDown={(event) => {
                          handleChatInputKeyDown(event, { sendOnEnter: false });
                          if (event.defaultPrevented) {
                            return;
                          }
                          if (event.key === 'Enter' && !event.shiftKey) {
                            event.preventDefault();
                            void handleLandingSendMessage();
                            return;
                          }
                        }}
                        onKeyUp={handleChatInputKeyUp}
                        onSelect={handleChatInputSelectionChange}
                        onPaste={handleChatInputPaste}
                        className={`block min-h-36 w-full resize-none bg-transparent px-6 py-6 text-lg leading-relaxed outline-none ${
                          isDarkMode ? 'text-slate-100 placeholder:text-slate-500' : 'text-slate-900 placeholder:text-slate-400'
                        }`}
                        rows={4}
                      />
                      {chatAttachments.length > 0 ? (
                        <div className="flex flex-wrap gap-2 px-5 pb-4">
                          {chatAttachments.map((attachment, index) => (
                            <div
                              key={attachment.id}
                              className={`group flex max-w-[15rem] items-center gap-2 rounded-xl border p-1.5 pr-2 text-sm font-medium ${
                                isDarkMode ? 'border-slate-700 bg-slate-900 text-slate-100' : 'border-slate-200 bg-slate-50 text-slate-700'
                              }`}
                            >
                              {attachment.source === 'drive' ? (
                                <GoogleDriveIcon className="h-8 w-8 shrink-0 rounded-lg p-1.5" />
                              ) : attachment.previewUrl ? (
                                <img
                                  src={attachment.previewUrl}
                                  alt=""
                                  className="h-8 w-8 shrink-0 rounded-lg object-cover"
                                />
                              ) : (
                                <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                                  isDarkMode ? 'bg-slate-800 text-slate-400' : 'bg-white text-slate-500'
                                }`}>
                                  <FileIcon size={16} />
                                </span>
                              )}
                              <span className="min-w-0 flex-1 truncate">{attachment.name}</span>
                              <button
                                type="button"
                                onClick={() => handleRemoveChatAttachment(index)}
                                className={`shrink-0 rounded-md p-1 transition ${
                                  isDarkMode ? 'text-slate-500 hover:bg-slate-800 hover:text-rose-300' : 'text-slate-400 hover:bg-slate-100 hover:text-rose-500'
                                }`}
                                aria-label={`Remove ${attachment.name}`}
                              >
                                <X size={14} />
                              </button>
                            </div>
                          ))}
                        </div>
                      ) : null}
                      {(isMentionOpen || isCommandOpen) && (
                        <div className="absolute left-6 top-20 z-30 w-[30rem] max-w-[calc(100%-3rem)]">
                          {isMentionOpen ? (
                            <Card padding={1} className="landing-composer-suggestion-surface max-h-64 overflow-y-auto">
                              {mentionSuggestions.length ? (
                                mentionSuggestions.map((suggestion, index) => (
                                  <div
                                    key={suggestion.id}
                                    onMouseDown={(event) => event.preventDefault()}
                                  >
                                    <Item
                                      density="compact"
                                      label={suggestion.name}
                                      description={suggestion.detail || (suggestion.kind === 'file' ? 'File' : 'Knowledge')}
                                      startContent={(
                                        <AstryxIcon
                                          icon={suggestion.kind === 'file' ? FileIcon : BookOpen}
                                          size="sm"
                                        />
                                      )}
                                      isHighlighted={index === mentionSelectedIndex}
                                      onClick={() => handleSelectMention(suggestion)}
                                    />
                                  </div>
                                ))
                              ) : (
                                <div className="landing-composer-suggestion-empty">
                                  No matching files or knowledge bases
                                </div>
                              )}
                            </Card>
                          ) : null}
                          {isCommandOpen ? (
                            <Card padding={1} className="landing-composer-suggestion-surface max-h-72 overflow-y-auto">
                              {landingCommandGroups.length ? (
                                landingCommandGroups.map((group) => (
                                  <div key={group.category} className="py-0.5">
                                    <div className="landing-composer-suggestion-group-label">
                                      {group.category}
                                    </div>
                                    {group.commands.map((command) => {
                                      const absoluteIndex = commandSuggestions.findIndex((item) => item.id === command.id);
                                      const isSelectedCommand = absoluteIndex === commandSelectedIndex;
                                      const executableCommand = command.insertCommand || command.command;
                                      const Icon = command.category === 'Plugins'
                                        ? Sparkles
                                        : executableCommand.startsWith('/skill')
                                        ? Wrench
                                        : executableCommand.startsWith('/mcp')
                                          ? Plug
                                          : Sparkles;
                                      return (
                                        <div
                                          key={command.id}
                                          onMouseDown={(event) => event.preventDefault()}
                                        >
                                          <Item
                                            density="compact"
                                            label={command.command}
                                            description={command.description}
                                            startContent={<AstryxIcon icon={Icon} size="sm" />}
                                            endContent={isSelectedCommand ? (
                                              <span className="landing-composer-key-hint">Enter / Tab</span>
                                            ) : undefined}
                                            isHighlighted={isSelectedCommand}
                                            onClick={() => handleSelectCommand(command)}
                                          />
                                        </div>
                                      );
                                    })}
                                  </div>
                                ))
                              ) : (
                                <div className="landing-composer-suggestion-empty">
                                  No matching commands, skills, or MCP servers
                                </div>
                              )}
                            </Card>
                          ) : null}
                        </div>
                      )}
                      <div className={`landing-composer-footer flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3 ${
                        isDarkMode ? 'border-slate-800' : 'border-slate-100'
                      }`}>
                        <div className="landing-composer-toolbar flex min-w-0 flex-1 flex-wrap items-center gap-2">
                          <div className="landing-composer-quick-actions flex items-center gap-1">
                          <div className="relative">
                            <IconButton
                              label="Attach files"
                              tooltip="Attach files"
                              variant="ghost"
                              size="md"
                              icon={<Paperclip size={18} />}
                              onClick={() => setIsLandingAttachmentMenuOpen((prev) => !prev)}
                              isDisabled={isDriveImporting}
                            />
                            {isLandingAttachmentMenuOpen ? (
                              <div className={`absolute bottom-full left-0 z-40 mb-2 w-56 rounded-2xl border p-1.5 text-sm shadow-2xl backdrop-blur-md ${
                                isDarkMode ? 'border-slate-700/80 bg-slate-900/95 text-slate-100' : 'border-slate-200 bg-white/95 text-slate-800'
                              }`}>
                                <button
                                  type="button"
                                  onMouseDown={(event) => event.preventDefault()}
                                  onClick={() => {
                                    setIsLandingAttachmentMenuOpen(false);
                                    handleOpenLocalAttachmentPicker();
                                  }}
                                  className={`flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left transition ${
                                    isDarkMode ? 'hover:bg-slate-800' : 'hover:bg-slate-50'
                                  }`}
                                >
                                  <Upload size={16} className={isDarkMode ? 'text-slate-400' : 'text-slate-500'} />
                                  <span>Upload files</span>
                                </button>
                                <button
                                  type="button"
                                  onMouseDown={(event) => event.preventDefault()}
                                  onClick={() => {
                                    setIsLandingAttachmentMenuOpen(false);
                                    handleOpenDrivePicker();
                                  }}
                                  disabled={isDriveImporting}
                                  className={`flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left transition disabled:cursor-not-allowed disabled:opacity-50 ${
                                    isDarkMode ? 'hover:bg-slate-800' : 'hover:bg-slate-50'
                                  }`}
                                >
                                  {isDriveImporting ? (
                                    <Loader2 size={16} className={`animate-spin ${isDarkMode ? 'text-slate-400' : 'text-slate-500'}`} />
                                  ) : (
                                    <GoogleDriveIcon className="h-4 w-4 shrink-0" />
                                  )}
                                  <span>Google Drive</span>
                                </button>
                              </div>
                            ) : null}
                          </div>
                          <IconButton
                            label="Add context"
                            tooltip="Add context (@)"
                            variant="ghost"
                            size="md"
                            icon={<span className="lumo-composer-at">@</span>}
                            onClick={handleInsertKnowledgeTrigger}
                            isDisabled={isDriveImporting}
                          />
                          <IconButton
                            label="Commands"
                            tooltip="Browse commands (/)"
                            variant="ghost"
                            size="md"
                            icon={<span className="lumo-composer-slash">/</span>}
                            onClick={handleInsertSlashTrigger}
                            isDisabled={isDriveImporting}
                          />
                          </div>
                          <div className="landing-composer-routing flex min-w-0 items-center">
                          <div ref={landingWorkspacePickerRef} className="landing-composer-workspace-menu relative">
                            <button
                              type="button"
                              onClick={() => {
                                setIsLandingWorkspacePickerOpen((value) => !value);
                                setLandingWorkspaceQuery('');
                              }}
                              className="landing-composer-workspace-trigger flex items-center justify-between gap-2 px-3 text-left text-sm font-medium"
                              aria-label="Select workspace"
                              aria-expanded={isLandingWorkspacePickerOpen}
                            >
                              <span className="truncate">{selectedWorkspace?.name || 'New Workspace'}</span>
                              <ChevronDown size={16} className="shrink-0 opacity-70" />
                            </button>
                            {isLandingWorkspacePickerOpen ? (
                              <div className={`absolute bottom-full left-0 z-30 mb-2 w-[28rem] max-w-[min(28rem,calc(100vw-3rem))] overflow-hidden rounded-2xl border shadow-2xl ${
                                isDarkMode ? 'border-slate-700 bg-slate-950 text-slate-100' : 'border-slate-200 bg-white text-slate-900'
                              }`}>
                                <div className={`border-b p-2 ${isDarkMode ? 'border-slate-800' : 'border-slate-100'}`}>
                                  <label className={`flex h-9 items-center gap-2 rounded-xl px-3 ${
                                    isDarkMode ? 'bg-slate-900 text-slate-400' : 'bg-slate-50 text-slate-500'
                                  }`}>
                                    <Search size={15} className="shrink-0" />
                                    <input
                                      value={landingWorkspaceQuery}
                                      onChange={(event) => setLandingWorkspaceQuery(event.target.value)}
                                      placeholder="Search workspaces"
                                      className={`min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-current ${
                                        isDarkMode ? 'text-slate-100' : 'text-slate-900'
                                      }`}
                                    />
                                  </label>
                                </div>
                                <div className="max-h-72 overflow-y-auto p-1.5">
                                  <button
                                    type="button"
                                    onClick={handleCreateLandingWorkspace}
                                    className={`flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm font-medium transition ${
                                      isDarkMode ? 'hover:bg-slate-800' : 'hover:bg-slate-50'
                                    }`}
                                  >
                                    <Plus size={15} className="shrink-0" />
                                    <span>New Workspace</span>
                                  </button>
                                  {landingFilteredWorkspaces.map((workspace) => (
                                    <button
                                      key={workspace.id}
                                      type="button"
                                      onClick={() => handleLandingWorkspaceSelect(workspace)}
                                      className={`flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left text-sm transition ${
                                        selectedWorkspace?.id === workspace.id
                                          ? isDarkMode ? 'bg-sky-500/15 text-sky-200' : 'bg-blue-50 text-blue-700'
                                          : isDarkMode ? 'hover:bg-slate-800' : 'hover:bg-slate-50'
                                      }`}
                                    >
                                      <span className="truncate">{workspace.name}</span>
                                      {selectedWorkspace?.id === workspace.id ? <Check size={15} className="shrink-0" /> : null}
                                    </button>
                                  ))}
                                  {!landingFilteredWorkspaces.length ? (
                                    <div className={`px-3 py-4 text-sm ${isDarkMode ? 'text-slate-500' : 'text-slate-400'}`}>
                                      No workspaces found
                                    </div>
                                  ) : null}
                                </div>
                              </div>
                            ) : null}
                          </div>
                          <span className="landing-composer-routing-divider" aria-hidden="true" />
                          <DropdownMenu
                            className="landing-composer-mode-menu"
                            placement="above"
                            menuWidth={220}
                            button={{
                              label: landingPersonas.find((persona) => persona.name === normalizePersonaName(activeConversationPersona || selectedPersona || DEFAULT_PERSONA_NAME))?.displayName
                                || normalizePersonaName(activeConversationPersona || selectedPersona || DEFAULT_PERSONA_NAME),
                              variant: 'ghost',
                              size: 'md',
                              className: 'landing-composer-mode-trigger',
                              tooltip: 'Select agent mode',
                            }}
                            items={landingPersonas.map((persona) => ({
                              label: persona.displayName || persona.name,
                              icon: persona.name === normalizePersonaName(activeConversationPersona || selectedPersona || DEFAULT_PERSONA_NAME)
                                ? <Check size={15} />
                                : undefined,
                              onClick: () => handleModeChange({ target: { value: persona.name } } as ChangeEvent<HTMLSelectElement>),
                            }))}
                          />
                          </div>
                        </div>
                        <IconButton
                          label="Send message"
                          tooltip="Send message"
                          variant="primary"
                          size="lg"
                          icon={<ArrowUp size={20} />}
                          onClick={() => void handleLandingSendMessage()}
                          isDisabled={isDriveImporting || (!chatMessage.trim() && !chatAttachments.length)}
                        />
                      </div>
                    </div>
                    {!chatMessage && !chatAttachments.length && !composerTags.length && !isDriveImporting && (
                      <div className="landing-prompt-suggestions" role="group" aria-label="Starter prompts">
                        {starterPrompts.map(({ label, prompt, icon: StarterIcon }) => <Button
                          key={label}
                          className="landing-prompt-chip"
                          label={label}
                          tooltip={prompt}
                          icon={<StarterIcon size={16} />}
                          variant="secondary"
                          size="sm"
                          onClick={() => handleChooseComposerPrompt(prompt)}
                        />)}
                      </div>
                    )}
                    <input
                      type="file"
                      ref={attachmentInputRef}
                      className="hidden"
                      multiple
                      accept="image/*,.pdf,.md,.txt,.doc,.docx"
                      onChange={handleChatAttachmentChange}
                    />
                  </div>
                </div>
              </div>
            ) : (
              <>
            {/* Middle Pane: Files & Editor */}
            <div
              className="flex min-w-0 min-h-0 flex-col overflow-hidden"
              style={workspacePaneStyles}
            >
              {/* Workspace Header */}
              <div className={`px-4 py-3 flex items-center gap-3 ${
                isDarkMode ? 'border-b border-[#223047] bg-[#08111f]' : 'border-b border-gray-200'
              }`}>
                <button
                  type="button"
                  onClick={handleOpenLandingPage}
                  className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border transition ${
                    isDarkMode
                      ? 'border-slate-700 text-slate-300 hover:bg-slate-800 hover:text-slate-100'
                      : 'border-slate-200 text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                  title="Home"
                  aria-label="Go to landing page"
                >
                  <Home size={17} />
                </button>
                <div className="min-w-0 flex-1">
                {selectedWorkspace ? (
                  isWorkspaceRenameActive
                  && selectedWorkspace.canEdit
                  && (selectedWorkspace.visibility !== 'team' || selectedWorkspace.role === 'owner') ? (
                    <input
                      ref={workspaceNameInputRef}
                      value={workspaceNameDraft}
                      onChange={(event) => setWorkspaceNameDraft(event.target.value)}
                      onBlur={() => {
                        void commitWorkspaceRename();
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          void commitWorkspaceRename();
                        } else if (event.key === 'Escape') {
                          event.preventDefault();
                          cancelWorkspaceRename();
                        }
                      }}
                      disabled={workspaceRenameBusy}
                      aria-label="Workspace name"
                      className={`w-full max-w-[24rem] rounded-lg px-3 py-1.5 text-lg font-semibold outline-none ring-2 disabled:cursor-wait ${
                        isDarkMode
                          ? 'border border-sky-500/40 bg-slate-900 text-slate-100 ring-sky-500/20'
                          : 'border border-blue-200 bg-white text-gray-800 ring-blue-100'
                      }`}
                    />
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        if (
                          !selectedWorkspace.canEdit
                          || (selectedWorkspace.visibility === 'team' && selectedWorkspace.role !== 'owner')
                        ) return;
                        setWorkspaceNameDraft(selectedWorkspace.name);
                        setIsWorkspaceRenameActive(true);
                      }}
                      className={`flex items-center gap-2 text-left text-lg font-semibold ${
                        selectedWorkspace.canEdit
                        && (selectedWorkspace.visibility !== 'team' || selectedWorkspace.role === 'owner')
                          ? isDarkMode ? 'text-slate-100 hover:text-sky-300' : 'text-gray-800 hover:text-blue-700'
                          : isDarkMode ? 'cursor-default text-slate-100' : 'cursor-default text-gray-800'
                      }`}
                    >
                      <span>{selectedWorkspace.name}</span>
                      {selectedWorkspace.canEdit
                        && (selectedWorkspace.visibility !== 'team' || selectedWorkspace.role === 'owner')
                        ? <Edit size={16} className={isDarkMode ? 'text-slate-500' : 'text-gray-400'} />
                        : null}
                    </button>
                  )
                ) : (
                  <h2 className={`text-lg font-semibold ${isDarkMode ? 'text-slate-100' : 'text-gray-800'}`}>No workspace selected</h2>
                )}
                </div>
                {selectedWorkspace?.visibility === 'team' ? (
                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setCollaborationWorkspace(selectedWorkspace)}
                      className={`inline-flex h-9 items-center justify-center gap-2 rounded-lg px-3 text-sm font-medium ${
                        isDarkMode
                          ? 'bg-slate-800 text-slate-200 hover:bg-slate-700'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      <MessageSquare size={15} />
                      Discuss
                    </button>
                  </div>
                ) : null}
                {canSyncSelectedDraft && selectedWorkspace ? (
                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleSyncDraftWorkspace(selectedWorkspace)}
                      disabled={syncingDraftWorkspaceId === selectedWorkspace.id}
                      title="Sync the latest Shared Working version into My draft"
                      className={`inline-flex h-9 items-center justify-center gap-2 rounded-lg px-3 text-sm font-medium disabled:cursor-wait disabled:opacity-60 ${
                        isDarkMode
                          ? 'bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
                          : 'bg-amber-50 text-amber-700 hover:bg-amber-100'
                      }`}
                    >
                      <RotateCcw size={15} />
                      {syncingDraftWorkspaceId === selectedWorkspace.id ? 'Syncing…' : DRAFT_SYNC_ACTION_LABEL}
                    </button>
                  </div>
                ) : null}
              </div>
              {isPublishedMode && publishedVersionView ? (
                <div
                  role="status"
                  className={`flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-xs ${
                    isDarkMode
                      ? 'border-b border-[#223047] bg-slate-900/70 text-slate-300'
                      : 'border-b border-gray-200 bg-slate-50 text-slate-600'
                  }`}
                >
                  <span className="font-semibold">{publishedVersionLabel(publishedVersionView)}</span>
                  <span>
                    Immutable snapshot locked {new Date(publishedVersionView.createdAt).toLocaleString()}
                    {publishedVersionView.note ? ` · ${publishedVersionView.note}` : ''}
                  </span>
                  <button
                    type="button"
                    onClick={handleExitPublishedVersion}
                    className={`ml-auto inline-flex h-7 items-center rounded-lg px-2.5 font-semibold ${
                      isDarkMode
                        ? 'bg-sky-500/15 text-sky-200 hover:bg-sky-500/25'
                        : 'bg-blue-50 text-blue-700 hover:bg-blue-100'
                    }`}
                  >
                    Return to Working version
                  </button>
                </div>
              ) : null}
              <div className="flex-1 flex min-h-0">
                {/* File Explorer */}
                <div
                  className={`flex flex-col overflow-hidden min-h-0 ${
                    isDarkMode ? 'bg-[#08111f] border-r border-[#223047]' : 'bg-white border-r border-gray-200'
                  }`}
                  style={filePaneStyles}
                >
                  <div
                    className={`px-3 py-3 flex items-center ${isFilePaneVisible ? 'justify-between' : 'justify-center'
                      } ${isDarkMode ? 'border-b border-[#223047]' : 'border-b border-gray-200'
                      }`}
                  >
                    <div className={`flex items-center ${isFilePaneVisible ? 'gap-3' : ''}`}>
                      <IconButton
                        label={isFilePaneVisible ? 'Collapse files' : 'Expand files'}
                        icon={(
                          <ChevronLeft
                            size={16}
                            className={`transition-transform duration-300 ${
                              isFilePaneVisible ? '' : 'rotate-180'
                            }`}
                          />
                        )}
                        variant="secondary"
                        size="sm"
                        onClick={() => setIsFilePaneVisible(!isFilePaneVisible)}
                      />
                      {isFilePaneVisible && <h3 className={`text-base font-semibold ${isDarkMode ? 'text-slate-100' : 'text-gray-800'}`}>Files</h3>}
                    </div>
                    {isFilePaneVisible && (
                      <div className="flex items-center space-x-1.5">
                        <input
                          type="file"
                          id="file-upload"
                          ref={fileUploadInputRef}
                          style={{ display: 'none' }}
                          onChange={handleFileUpload}
                          multiple
                        />
                        <input
                          type="file"
                          id="folder-upload"
                          ref={(element) => {
                            folderUploadInputRef.current = element;
                            element?.setAttribute('webkitdirectory', '');
                            element?.setAttribute('directory', '');
                          }}
                          style={{ display: 'none' }}
                          onChange={handleFolderUpload}
                          multiple
                        />
                        <div ref={fileActionMenuRef} className="relative">
                          <IconButton
                            label="Add files or folders"
                            icon={<Plus size={16} />}
                            variant="ghost"
                            size="sm"
                            onClick={() => setIsFileActionMenuOpen((prev) => !prev)}
                            isDisabled={!canMutateContent}
                            aria-haspopup="menu"
                            aria-expanded={isFileActionMenuOpen}
                          />
                          {isFileActionMenuOpen && (
                            <div
                              role="menu"
                              className="cozy-owl-surface workspace-file-action-menu absolute left-0 top-full z-[1300] mt-2 min-w-[12rem] rounded-lg border py-1 text-sm"
                            >
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  setIsFileActionMenuOpen(false);
                                  fileUploadInputRef.current?.click();
                                }}
                                className="flex w-full items-center gap-2 px-3 py-2 text-left"
                              >
                                <Upload size={15} />
                                <span>Upload files</span>
                              </button>
                              {canRecordMeeting && <Button role="menuitem" label={meetingActionLabel} icon={<AudioLines size={15} />} variant="ghost" size="sm" onClick={() => void openMeeting()} />}
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  setIsFileActionMenuOpen(false);
                                  void handleCreateFolder();
                                }}
                                className="flex w-full items-center gap-2 px-3 py-2 text-left"
                              >
                                <FolderPlus size={15} />
                                <span>Create folder</span>
                              </button>
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  setIsFileActionMenuOpen(false);
                                  folderUploadInputRef.current?.click();
                                }}
                                className="flex w-full items-center gap-2 px-3 py-2 text-left"
                              >
                                <FolderUp size={15} />
                                <span>Upload folder</span>
                              </button>
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  setIsFileActionMenuOpen(false);
                                  handleOpenDrivePicker();
                                }}
                                disabled={!selectedWorkspace || isDriveImporting}
                                className="flex w-full items-center gap-2 px-3 py-2 text-left disabled:cursor-not-allowed disabled:opacity-50"
                              >
                                {isDriveImporting ? (
                                  <Loader2 size={15} className="shrink-0 animate-spin" />
                                ) : (
                                  <GoogleDriveIcon className="h-4 w-4 shrink-0" />
                                )}
                                <span>Google Drive</span>
                              </button>
                            </div>
                          )}
                        </div>
                        <IconButton
                          label="Refresh files"
                          icon={<RotateCcw size={16} />}
                          variant="ghost"
                          size="sm"
                          onClick={handleRefreshFiles}
                          isDisabled={!selectedWorkspace}
                        />
                        <IconButton
                          label="Select all files"
                          icon={<CheckSquare size={16} />}
                          variant="ghost"
                          size="sm"
                          onClick={handleSelectAllFiles}
                          isDisabled={!canMutateContent || visibleFiles.length === 0}
                        />
                        <IconButton
                          label="Delete selected files"
                          icon={<Trash size={16} />}
                          variant="destructive"
                          size="sm"
                          onClick={handleBulkDelete}
                          isDisabled={!canMutateContent || selectedFiles.size === 0}
                        />
                      </div>
                    )}
                  </div>
                  {isFilePaneVisible && hiddenFileCount > 0 && (
                    <div className={`px-4 pb-2 text-xs flex items-center justify-between ${
                      isDarkMode ? 'text-slate-500' : 'text-gray-500'
                    }`}>
                      <span>
                        {showSystemFiles
                          ? `Showing ${files.length} files`
                          : `Showing ${visibleFiles.length} of ${files.length}`}
                      </span>
                      <ToggleButton
                        label={showSystemFiles ? 'Hide system files' : `Show ${hiddenFileCount} hidden`}
                        size="sm"
                        isPressed={showSystemFiles}
                        onPressedChange={setShowSystemFiles}
                      />
                    </div>
                  )}
                  <div
                    className={`flex-1 overflow-hidden min-h-0 transition-opacity duration-200 ${isFilePaneVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
                      }`}
                    aria-hidden={!isFilePaneVisible}
                  >
                    <div className="h-full min-h-0 px-3 py-2">
                      <FileStatusFilterBar
                        counts={fileStatusCounts}
                        total={visibleFiles.length}
                        value={fileStatusFilter}
                        onChange={setFileStatusFilter}
                      />
                      <WorkspaceFileDropZone
                        key={selectedWorkspace?.id || 'none'}
                        workspaceId={selectedWorkspace?.id || ''}
                        readOnly={!canMutateContent}
                        onUploaded={async workspaceId => {
                          markPrivateWorkspaceChanged(workspaceId);
                          if (selectedWorkspaceIdRef.current === workspaceId) await loadFilesForWorkspace(workspaceId);
                        }}
                      >
                        {uploadDropTargetPath => (
                          <WorkspaceFileTree
                            uploadDropTargetPath={uploadDropTargetPath}
                            fileStatusById={fileStatusById}
                            workspaceId={selectedWorkspace?.id}
                            onStatusChanged={() => {
                              if (selectedWorkspace) void loadFilesForWorkspace(selectedWorkspace.id);
                            }}
                            files={statusFilteredFiles}
                            folderPaths={visibleFolderPaths}
                            colorMode={colorMode}
                            selectedFileId={selectedFile?.id || null}
                            selectedDashboardPath={selectedDashboardPath}
                            selectedFiles={selectedFiles}
                            copiedPublicUrlFileId={copiedPublicUrlFileId}
                            dashboardArtifactsByPath={dashboardArtifactsByPath}
                            readOnly={!canMutateContent}
                            isDraftWorkspaceFile={isDraftWorkspaceFile}
                            onSelectFile={(file) => {
                              setShowMeeting(false);
                              setIsCalendarCanvas(false);
                              setSelectedFile(file);
                              setSelectedFileDetails(null);
                              setFileContent('');
                              setIsEditMode(canMutateContent && shouldForceEditMode(file.name));
                            }}
                            onSelectFolder={handleDashboardFolderSelect}
                            onToggleFileSelection={handleFileSelect}
                            onCopyPublicUrl={handleCopyFilePublicUrl}
                            onRenameFile={handleRenameFile}
                            onRenameFolder={handleRenameFolder}
                            onDeleteFile={handleDeleteSingleFile}
                            onDeleteFolder={handleDeleteFolder}
                            onMoveFiles={handleMoveFiles}
                            onMoveFolder={handleMoveFolder}
                          />
                        )}
                      </WorkspaceFileDropZone>
                    </div>
                  </div>
                </div>

                <PaneResizeHandle
                  disabled={!isFilePaneVisible || isAgentPaneFullScreen}
                  isDarkMode={isDarkMode}
                  isResizing={filePaneResize.isResizing}
                  {...filePaneResize.createHandleProps('ltr')}
                />

                {/* Content Editor */}
                <div className={`flex-1 flex flex-col overflow-hidden min-w-0 min-h-0 ${
                  isDarkMode ? 'bg-[#0e1728]' : 'bg-gray-50'
                }`}>
                  {meetingCanvas ? meetingCanvas : isCalendarCanvas ? <div className="calendar-canvas-slot" ref={setCalendarCanvasTarget} /> : <>
                  <div className={`px-4 py-3 flex flex-wrap gap-2 justify-between items-center ${
                    isDarkMode ? 'border-b border-[#223047]' : 'border-b border-gray-200'
                  }`}>
                    <div className="flex min-w-0 flex-wrap items-center gap-3">
                      <h3 title={canvasTitle} className={`truncate text-base font-semibold ${isDarkMode ? 'text-slate-100' : 'text-gray-800'}`}>{canvasTitle}</h3>
                      {selectedFile && selectedWorkspace && fileStatusById[String(selectedFile.id)] && (
                        <>
                          <FileStatusChip
                            workspaceId={selectedWorkspace.id}
                            fileId={selectedFile.id}
                            size="sm"
                            status={fileStatusById[String(selectedFile.id)].status}
                            drift={fileStatusById[String(selectedFile.id)].drift}
                            hideSubmitForReview
                            onChanged={() => { void loadFilesForWorkspace(selectedWorkspace.id); }}
                          />
                          {fileStatusById[String(selectedFile.id)].status === 'published' && (
                            <GoogleDriveDeliveryButton workspaceId={selectedWorkspace.id} fileId={selectedFile.id} />
                          )}
                        </>
                      )}
                    </div>
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      {selectedWorkspace?.linkedTeamWorkspaceId
                        && selectedWorkspace.publicationStatus !== 'detached' ? (
                        <Button
                          label="Review changes"
                          variant="secondary"
                          size="sm"
                          icon={<GitCompareArrows size={16} />}
                          onClick={() => setReviewChangesWorkspace(selectedWorkspace)}
                        />
                      ) : null}
                      <div ref={setAnnotationToolbarTarget} className="flex items-center" />
                      {canCopyImageUrl && (
                        <IconButton
                          label={copiedImageUrl ? 'Copied to clipboard' : 'Copy image public URL'}
                          icon={copiedImageUrl ? <Check size={16} /> : <LinkIcon size={16} />}
                          variant="ghost"
                          size="sm"
                          onClick={handleCopyImageUrl}
                        />
                      )}
                      <IconButton
                        label={copiedWorkspaceContent ? 'Copied to clipboard' : 'Copy file content'}
                        icon={copiedWorkspaceContent ? <Check size={16} /> : <Copy size={16} />}
                        variant="ghost"
                        size="sm"
                        onClick={handleCopyWorkspaceContent}
                        isDisabled={!selectedFile}
                      />
                      {canPrintOrDownloadFile && (
                        <ButtonGroup label="Export file" size="sm">
                          <IconButton
                            label="Print file"
                            icon={<Printer size={16} />}
                            variant="secondary"
                            onClick={handlePrintActiveFile}
                          />
                          <IconButton
                            label="Download file"
                            icon={<Download size={16} />}
                            variant="secondary"
                            onClick={handleDownloadActiveFile}
                          />
                        </ButtonGroup>
                      )}
                      {/* History is not an export action. Every file carries a
                          provenance trail, including uploads such as PDFs and
                          images that cannot be printed or rendered here, so this
                          must not sit behind canPrintOrDownloadFile. */}
                      {selectedFile && (
                        <IconButton
                          label="File history"
                          icon={<History size={16} />}
                          variant="secondary"
                          size="sm"
                          onClick={() => setProvenanceFileId(selectedFile.id)}
                        />
                      )}
                      {!shouldForceEditMode(selectedFile?.name || '') && (
                        <ToggleButton
                          label="Edit file"
                          icon={<Edit size={16} />}
                          size="sm"
                          isPressed={isEditMode}
                          isDisabled={!canMutateContent || !selectedFile || !isFileEditable(selectedFile.name) || (isNativeDocx && (nativeDocxState.saving || !/^\d+$/.test(selectedFile.id)))}
                          onPressedChange={(isPressed) => {
                            if (isPressed && !isAgentPaneVisible) {
                              setIsAgentPaneVisible(true);
                            }
                            void toggleFileEditing(isPressed);
                          }}
                        />
                      )}
                      {isPublishedMode || (isNativeDocx && !isEditMode) ? null : (
                        <Button
                          label={(isNativeDocx ? nativeDocxState.saving : fileSaveStatus === 'saving') ? 'Saving…' : 'Save'}
                          variant="primary"
                          size="sm"
                          onClick={saveActiveFile}
                          isDisabled={!canMutateContent || !isEditMode || !selectedFile || (isNativeDocx ? nativeDocxState.saving || !nativeDocxState.dirty : fileSaveStatus === 'saving' || (fileSaveStatus !== 'error' && !isDraftWorkspaceFile(selectedFile) && fileContent === lastAutoSavedContentRef.current))}
                        />
                      )}
                      {isEditMode && !isPublishedMode && isNativeDocx && <span role="status" className="text-xs text-slate-400">{nativeDocxState.saving ? 'Saving changes…' : nativeDocxState.error ? 'Save failed · edits kept' : nativeDocxState.dirty ? 'Unsaved changes' : 'All changes saved'}</span>}
                      {isEditMode && !isPublishedMode && !isNativeDocx && (
                        <span role={fileSaveStatus === 'error' ? 'alert' : 'status'} className={`text-xs ${fileSaveStatus === 'error' ? 'text-red-500' : 'text-slate-400'}`}>
                          {fileSaveStatus === 'saving' ? 'Saving changes…' : fileSaveStatus === 'error' ? 'Save failed. Your edits are still open; retry Save.' : selectedFile && isDraftWorkspaceFile(selectedFile) ? 'Save to create this file' : fileContent !== lastAutoSavedContentRef.current ? 'Unsaved changes · autosaves after 2 seconds' : 'All changes saved · autosave on'}
                        </span>
                      )}
                      {!isEditMode && (
                        <ButtonGroup label="Canvas zoom" size="sm">
                          <IconButton
                            label="Zoom out canvas"
                            icon={<Minus size={16} />}
                            variant="secondary"
                            onClick={handleCanvasZoomOut}
                            isDisabled={!canZoomOutCanvas}
                          />
                          <Button
                            label={`Reset canvas zoom to 100%. Current zoom ${Math.round(canvasZoom * 100)}%`}
                            variant="secondary"
                            size="sm"
                            onClick={handleCanvasZoomReset}
                          >
                            {Math.round(canvasZoom * 100)}%
                          </Button>
                          <IconButton
                            label="Zoom in canvas"
                            icon={<Plus size={16} />}
                            variant="secondary"
                            onClick={handleCanvasZoomIn}
                            isDisabled={!canZoomInCanvas}
                          />
                        </ButtonGroup>
                      )}
                    </div>
                  </div>
                  <div className="flex-1 overflow-hidden min-h-0">
                    {privateWorkBanner}
                    <OfficeDocumentContext.Provider value={officeDocumentContext}><CanvasAnnotations toolbarTarget={annotationToolbarTarget} workspace={selectedWorkspace} filePath={isEditMode && isNativeDocx ? undefined : selectedFile?.name} fileId={selectedFile && Number.isFinite(Number(selectedFile.id)) ? Number(selectedFile.id) : undefined} anchorVersionId={(selectedFileDetails && selectedFile && selectedFileDetails.id === selectedFile.id ? selectedFileDetails.currentVersionId : selectedFile?.currentVersionId) || undefined} sourceThreadId={releaseBReady ? activeThreadAssociation?.threadId : undefined} releaseBReady={releaseBReady} canvasDirty={canvasDirty} onAgentChat={handleAnnotationChat}>
                    {isEditMode && !isPublishedMode && selectedWorkspace ? (
                      <Suspense fallback={editorLoadingFallback}>
                        <FileEditor
                          file={selectedFileDetails || selectedFile}
                          fileContent={fileContent}
                          onContentChange={setFileContent}
                          nativeDocxRef={nativeDocxRef}
                          onNativeDocxStateChange={setNativeDocxState}
                          workspaceId={selectedWorkspace.id}
                          colorMode={colorMode}
                        />
                      </Suspense>
                    ) : slideStyleCanvas ? slideStyleCanvas : (
                      <div className={isDashboardCanvas ? 'flex h-full w-full min-h-0 flex-col overflow-hidden' : 'h-full w-full overflow-y-auto overflow-x-hidden'}>
                        {isDashboardCanvas ? (
                          selectedWorkspace && resolvedDashboardFolder ? (
                            <DashboardCanvas
                              workspaceId={selectedWorkspace.id}
                              dashboardPath={resolvedDashboardFolder}
                            />
                          ) : (
                            <div className="flex h-full items-center justify-center bg-white text-sm text-slate-500">
                              Opening dashboard…
                            </div>
                          )
                        ) : (
                          <div
                            className="h-full origin-top-left"
                            style={{
                              transform: `scale(${canvasZoom})`,
                              width: `${100 / canvasZoom}%`,
                              minHeight: `${100 / canvasZoom}%`,
                            }}
                          >
                            <Suspense fallback={canvasLoadingFallback}>
                              <UIBlockRenderer
                                blocks={canvasBlocks}
                                workspaceId={selectedWorkspace?.id}
                                className="h-full w-full"
                                emptyState={
                                  <div className={`text-center ${isDarkMode ? 'text-slate-500' : 'text-gray-400'}`}>
                                    <p>Select a file to view its content</p>
                                  </div>
                                }
                              />
                            </Suspense>
                          </div>
                        )}
                      </div>
                    )}
                    </CanvasAnnotations></OfficeDocumentContext.Provider>
                  </div>
                  </>}
                </div>
              </div>
            </div>

            <PaneResizeHandle
              disabled={!isAgentPaneVisible || isAgentPaneFullScreen}
              isDarkMode={isDarkMode}
              isResizing={agentPaneResize.isResizing}
              {...agentPaneResize.createHandleProps('rtl')}
            />

            <AgentChatPane
              agentChatFocusKey={annotationChatFocusKey}
              colorMode={colorMode}
              agentPaneStyles={agentPaneStyles}
              isAgentPaneVisible={isAgentPaneVisible}
              isAgentPaneFullScreen={isAgentPaneFullScreen}
              isEditMode={isEditMode}
              isHistoryOpen={isHistoryOpen}
              personas={personas}
              selectedPersona={normalizePersonaName(activeConversationPersona || selectedPersona || DEFAULT_PERSONA_NAME)}
              conversationHistory={conversationHistory}
              activeConversationId={activeConversationId}
              conversationStreaming={conversationStreaming}
              messages={messages}
              isStreaming={isStreaming}
              isPreparingAttachments={isDriveImporting}
              personaDisplayName={personaDisplayName}
              messageBubbleMaxWidth={messageBubbleMaxWidth}
              markdownComponents={markdownComponents}
              expandedToolMessages={expandedToolMessages}
              copiedMessageId={copiedMessageId}
              interruptInputByMessageId={interruptInputByMessageId}
              interruptStructuredAnswersByMessageId={interruptStructuredAnswersByMessageId}
              interruptSelectedChoicesByMessageId={interruptSelectedChoicesByMessageId}
              interruptSubmittingByMessageId={interruptSubmittingByMessageId}
              interruptErrorByMessageId={interruptErrorByMessageId}
              chatMessage={chatMessage}
              promptSuggestion={promptSuggestion}
              onAcceptPromptSuggestion={handleAcceptPromptSuggestion}
              chatAttachments={chatAttachments}
              commandTags={composerTags}
              isMentionOpen={isMentionOpen}
              mentionSuggestions={mentionSuggestions}
              mentionSelectedIndex={mentionSelectedIndex}
              isCommandOpen={isCommandOpen}
              commandSuggestions={commandSuggestions}
              commandSelectedIndex={commandSelectedIndex}
              chatInputRef={chatInputRef}
              attachmentInputRef={attachmentInputRef}
              workspaceId={selectedWorkspace?.id}
              isSharedWorkspace={selectedWorkspace?.visibility === 'team'}
              sharedWorkspace={selectedWorkspace?.visibility === 'team' ? selectedWorkspace : undefined}
              viewedVersion={publishedVersionView || undefined}
              onTeamFilesChanged={() => { if (selectedWorkspace && !publishedVersionView) void loadFilesForWorkspace(selectedWorkspace.id); }}
              activeFilePath={selectedFile?.name || selectedDashboardPath || undefined}
              internetSearchEnabled={internetSearchEnabled}
              formatMessageTimestamp={formatMessageTimestamp}
              interruptFieldKey={interruptFieldKey}
              interruptActionFieldKey={interruptActionFieldKey}
              getInterruptKind={getInterruptKind}
              getInterruptActions={getInterruptActions}
              getPrimaryInterruptAction={getPrimaryInterruptAction}
              isPlanApprovalInterrupt={isPlanApprovalInterrupt}
              setInterruptInputByMessageId={setInterruptInputByMessageId}
              setInterruptStructuredAnswersByMessageId={setInterruptStructuredAnswersByMessageId}
              toggleInterruptSelectedChoice={toggleInterruptSelectedChoice}
              conversationAttentionById={conversationAttentionById}
              onToggleAgentPaneVisibility={() => setIsAgentPaneVisible((prev) => !prev)}
              onModeChange={handleModeChange}
              onToggleHistory={() => setIsHistoryOpen((prev) => !prev)}
              onNewChat={handleNewChat}
              onScheduleChat={() => openScheduleDialog()}
              onScheduleMessage={(message) => openScheduleDialog(message)}
              onToggleFullScreen={toggleAgentPaneFullScreen}
              onCloseHistory={() => setIsHistoryOpen(false)}
              onSelectConversation={handleSelectConversationFromHistory}
              onDeleteConversation={handleDeleteConversation}
              onToggleToolActivityVisibility={toggleToolActivityVisibility}
              onCopyMessageText={handleCopyMessageText}
              onRerunMessage={handleRerunMessage}
              onPrepareInterruptAction={prepareInterruptAction}
              onInterruptAction={handleInterruptAction}
              onChatInputChange={handleChatInputChange}
              onChatInputKeyDown={handleChatInputKeyDown}
              onChatInputKeyUp={handleChatInputKeyUp}
              onChatInputSelectionChange={handleChatInputSelectionChange}
              onChatInputPaste={handleChatInputPaste}
              onOpenLocalAttachmentPicker={handleOpenLocalAttachmentPicker}
              onInsertKnowledgeTrigger={handleInsertKnowledgeTrigger}
              onToggleInternetSearch={() => setInternetSearchEnabled((prev) => !prev)}
              onInsertSlashTrigger={handleInsertSlashTrigger}
              onStopStreaming={handleStopStreaming}
              onSendMessage={handleSendMessage}
              onChatAttachmentChange={handleChatAttachmentChange}
              onRemoveChatAttachment={handleRemoveChatAttachment}
              onRemoveCommandTag={handleRemoveComposerTag}
              onSelectMention={handleSelectMention}
              onSelectCommand={handleSelectCommand}
              onInteractionSubmit={handleInteractionSubmit}
              onOpenCollaboration={() => {
                if (selectedWorkspace?.visibility === 'team') {
                  setCollaborationWorkspace(selectedWorkspace);
                }
              }}
              onOpenPrivateWorkingCopy={handleOpenPrivateWorkingCopy}
            />
              </>
            )}
            <LumoPet
              visible={isLumoVisible}
              onClose={() => setLumoVisibility(false)}
              colorMode={colorMode}
              workspaceName={selectedWorkspace?.name}
              activeFileName={selectedFile?.name || selectedDashboardPath}
              aiBusy={isStreaming}
              hasSuggestion={hasPendingInterruptMessage}
              onPrompt={handleLumoPrompt}
            />
          </div>
        </Box>
          </>
        )}
      </Box>
      {meetingSession && <>
        <MeetingTranscriptHost slot={meetingSlot}>
          <Suspense fallback={<p role="status">Opening meeting recorder…</p>}>
            <MeetingTranscriptPanel onUnfinishedChange={setUnfinishedMeeting} workspaceName={meetingSession.workspace.name} workspaceId={meetingSession.workspace.id}
              onRecorded={file => {
                const id = meetingSession.workspace.id;
                addMeetingFile(id, file);
                if (meetingSlotRef.current && selectedWorkspaceIdRef.current === id) handleMobileSelectFile(file);
                setMeetingSession(null);
              }} onClose={() => setMeetingSession(null)} />
          </Suspense>
        </MeetingTranscriptHost>
        {!meetingSlot && <div className="cozy-owl-surface meeting-transcript-return">
          <Button label="Return to meeting transcript" icon={<AudioLines size={16} />} onClick={() => void openMeeting()} />
        </div>}
      </>}
      <AlertDialog
        isOpen={shouldProtectMeeting && (meetingNavigation.state === 'blocked' || confirmMeetingSignOut)}
        onOpenChange={open => {
          if (open) return;
          if (meetingNavigation.state === 'blocked') meetingNavigation.reset();
          setConfirmMeetingSignOut(false);
        }}
        title="Discard recording and leave?"
        description="Leaving now will discard this unfinished recording. Stay to finish saving it."
        cancelLabel="Stay"
        actionLabel="Discard and leave"
        actionVariant="destructive"
        onAction={() => {
          setMeetingSession(null);
        }}
      />
      <CalendarWorkspace
        open={isCalendarDrawerOpen || isCalendarCanvas}
        compact={!isCalendarCanvas}
        canvasTarget={calendarCanvasTarget}
        isMobile={isMobileViewport}
        workspaceId={selectedWorkspace?.id}
        workspaces={workspaces.filter(workspace => workspace.visibility !== 'team' && workspace.status !== 'trashed' && workspace.role !== 'viewer').map(workspace => ({ id: workspace.id, name: workspace.name }))}
        onCreateAutomation={workspaceId => {
          const workspace = workspaces.find(candidate => candidate.id === workspaceId);
          if (!workspace) return;
          if (selectedWorkspace?.id !== workspaceId) handleSelectWorkspace(workspace);
          setScheduleDialogState({ draft: { name: '', prompt: '', cadence: 'daily', cronExpression: '0 9 * * *', timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, persona: DEFAULT_PERSONA_NAME, selectedSkills: [], contextRefs: [], taggedFiles: [], outputMode: 'new_conversation_per_run', notificationMode: 'failure' } });
        }}
        onClose={() => { setIsCalendarDrawerOpen(false); setIsCalendarCanvas(false); }}
        onOpenCalendar={() => { setShowMeeting(false); setIsCalendarDrawerOpen(false); setIsCalendarCanvas(true); setIsLandingPageVisible(false); setIsAgentPaneFullScreen(false); setMobileSurface('canvas'); }}
        onOpenAutomations={() => { setIsSchedulesPanelOpen(true); }}
        onEditAutomation={item => { const schedule = workspaceSchedules.find(s => s.id === item.schedule_id); if (schedule) openScheduleEditor(schedule); else { const workspace = workspaces.find(w => w.id === item.workspace_id); if (workspace) handleSelectWorkspace(workspace); setIsSchedulesPanelOpen(true); } }}
        onAgentContext={async (context, eventRef, sourceId) => {
          if (!selectedWorkspace || selectedWorkspace.visibility === 'team') {
            const personal = await handleCreateWorkspace({ name: 'Meeting preparation', stayOnLanding: false });
            if (!personal) throw new Error('A private workspace could not be opened for meeting preparation.');
          }
          calendarAgentRef.current = eventRef; calendarAgentSourceRef.current = sourceId; setChatMessage(context); setIsAgentPaneVisible(true); setIsAgentPaneFullScreen(false); setIsCalendarDrawerOpen(false); setMobileSurface('chat');
        }}
      />
      <WorkspaceSchedulesPanel
        open={isSchedulesPanelOpen}
        colorMode={colorMode}
        workspace={selectedWorkspace}
        schedules={workspaceSchedules}
        loading={schedulesLoading}
        error={schedulesError}
        busyScheduleId={busyScheduleId}
        leftOffset={isMobileViewport ? 0 : drawerOpen ? drawerWidth : 60}
        onClose={() => setIsSchedulesPanelOpen(false)}
        onRefresh={() => void loadSchedulesForWorkspace(selectedWorkspace?.id || null)}
        onEdit={openScheduleEditor}
        onDelete={handleDeleteSchedule}
        onToggleStatus={handleToggleScheduleStatus}
        onRunNow={handleRunScheduleNow}
      />
      <ScheduleDialog
        open={Boolean(scheduleDialogState)}
        colorMode={colorMode}
        workspaceName={selectedWorkspace?.name}
        initialDraft={scheduleDialogState?.draft || null}
        existingSchedule={scheduleDialogState?.schedule || null}
        availableSkills={availableSkills}
        saving={scheduleSaving}
        onClose={() => setScheduleDialogState(null)}
        onSubmit={handleSaveSchedule}
      />
      {workspaceFileDialog && (
        <div
          className="fixed inset-0 z-[1600] flex items-center justify-center bg-slate-950/50 p-4"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              handleCloseWorkspaceFileDialog();
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="workspace-file-dialog-title"
            className={`w-full max-w-md rounded-lg border p-5 shadow-2xl ${
              isDarkMode
                ? 'border-slate-700 bg-slate-950 text-slate-100'
                : 'border-slate-200 bg-white text-slate-950'
            }`}
          >
            <h2 id="workspace-file-dialog-title" className="text-lg font-semibold">
              {workspaceFileDialog.kind === 'create-folder'
                ? 'Create folder'
                : workspaceFileDialog.kind === 'rename-folder'
                  ? 'Rename folder'
                : workspaceFileDialog.kind === 'rename-file'
                  ? 'Rename file'
                : workspaceFileDialog.kind === 'delete-file'
                  ? 'Delete file'
                  : workspaceFileDialog.kind === 'delete-folder'
                    ? 'Delete folder'
                    : 'Delete selected files'}
            </h2>
            <div className={`mt-3 text-sm ${isDarkMode ? 'text-slate-300' : 'text-slate-600'}`}>
              {workspaceFileDialog.kind === 'create-folder' || workspaceFileDialog.kind === 'rename-folder' || workspaceFileDialog.kind === 'rename-file' ? (
                <label className="block">
                  <span className="sr-only">
                    {workspaceFileDialog.kind === 'rename-file' ? 'File name' : 'Folder name'}
                  </span>
                  <input
                    type="text"
                    autoFocus
                    value={workspaceFileDialog.value}
                    onChange={(event) => handleWorkspaceFileDialogValueChange(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        void handleConfirmWorkspaceFileDialog();
                      }
                    }}
                    disabled={workspaceFileDialog.busy}
                    className={`mt-1 h-10 w-full rounded-lg border px-3 text-sm outline-none transition focus:ring-2 ${
                      isDarkMode
                        ? 'border-slate-700 bg-slate-900 text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:ring-sky-500/30'
                        : 'border-slate-300 bg-white text-slate-950 placeholder:text-slate-400 focus:border-blue-500 focus:ring-blue-500/20'
                    }`}
                    placeholder={workspaceFileDialog.kind === 'rename-file' ? 'File name' : 'Folder name'}
                  />
                </label>
              ) : workspaceFileDialog.kind === 'delete-file' ? (
                <p>
                  Delete <span className="font-medium">{workspaceFileDialog.file.name}</span>?
                </p>
              ) : workspaceFileDialog.kind === 'delete-folder' ? (
                <p>
                  Delete folder <span className="font-medium">{workspaceFileDialog.folder.path}</span> and{' '}
                  {workspaceFileDialog.folder.fileCount} file{workspaceFileDialog.folder.fileCount === 1 ? '' : 's'} inside it?
                </p>
              ) : (
                <p>
                  Delete {workspaceFileDialog.fileCount} selected file{workspaceFileDialog.fileCount === 1 ? '' : 's'}?
                </p>
              )}
              {workspaceFileDialog.error && (
                <p className={`mt-3 text-sm ${isDarkMode ? 'text-rose-300' : 'text-rose-600'}`}>
                  {workspaceFileDialog.error}
                </p>
              )}
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={handleCloseWorkspaceFileDialog}
                disabled={workspaceFileDialog.busy}
                className={`inline-flex h-9 items-center justify-center rounded-lg px-4 text-sm font-medium disabled:opacity-50 ${
                  isDarkMode ? 'bg-slate-800 text-slate-100 hover:bg-slate-700' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmWorkspaceFileDialog()}
                disabled={workspaceFileDialog.busy}
                className={`inline-flex h-9 items-center justify-center gap-2 rounded-lg px-4 text-sm font-medium text-white disabled:opacity-50 ${
                  workspaceFileDialog.kind === 'create-folder'
                    ? 'bg-blue-600 hover:bg-blue-700'
                    : workspaceFileDialog.kind === 'rename-folder'
                      ? 'bg-blue-600 hover:bg-blue-700'
                    : workspaceFileDialog.kind === 'rename-file'
                      ? 'bg-blue-600 hover:bg-blue-700'
                    : 'bg-rose-600 hover:bg-rose-700'
                }`}
              >
                {workspaceFileDialog.busy && <Loader2 size={15} className="animate-spin" />}
                {workspaceFileDialog.kind === 'create-folder'
                  ? 'Create'
                  : workspaceFileDialog.kind === 'rename-folder'
                    ? 'Rename'
                  : workspaceFileDialog.kind === 'rename-file'
                    ? 'Rename'
                    : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
      <AlertDialog
        isOpen={pendingRerunConfirmation !== null}
        onOpenChange={(isOpen) => {
          if (!isOpen) {
            setPendingRerunConfirmation(null);
          }
        }}
        title="Redo from this message?"
        description="This will remove every message below it and run the request again."
        cancelLabel="Cancel"
        actionLabel="Redo"
        actionVariant="destructive"
        onAction={() => {
          const pending = pendingRerunConfirmation;
          setPendingRerunConfirmation(null);
          if (pending) {
            void handleRerunMessage(pending.messageId, {
              ...pending.options,
              skipConfirm: true,
            });
          }
        }}
      />
      <DrivePickerModal
        isOpen={isDrivePickerOpen}
        workspaceId={selectedWorkspace?.id}
        colorMode={colorMode}
        onClose={() => setIsDrivePickerOpen(false)}
        onConfirm={handleDrivePickerConfirm}
      />
      <WorkspaceShareDialog
        open={shareWorkspace !== null}
        workspace={shareWorkspace}
        onClose={() => setShareWorkspace(null)}
        onWorkspaceChanged={refreshWorkspaceList}
      />
      <WorkspaceCollaborationDialog
        open={collaborationWorkspace !== null}
        workspace={collaborationWorkspace}
        filePath={selectedFile?.name || selectedDashboardPath}
        initialObjectId={collaborationObjectId}
        releaseBReady={releaseBReady}
        onClose={() => { setCollaborationWorkspace(null); setCollaborationObjectId(null); }}
        onWorkspaceListChanged={refreshWorkspaceList}
      />
      <WorkspaceReviewChangesDialog
        open={reviewChangesWorkspace !== null}
        workspace={reviewChangesWorkspace}
        colorMode={colorMode}
        onClose={() => setReviewChangesWorkspace(null)}
        onSyncLatest={isLinkedDraftWorkspace(reviewChangesWorkspace)
          ? handleSyncDraftFromReviewChanges
          : undefined}
        syncing={Boolean(reviewChangesWorkspace)
          && syncingDraftWorkspaceId === reviewChangesWorkspace?.id}
        onSubmitted={async () => {
          await refreshWorkspaceList();
        }}
      />
      <WorkspacePublishDialog
        open={publishWorkspaceTarget !== null}
        workspace={publishWorkspaceTarget}
        onClose={() => setPublishWorkspaceTarget(null)}
        onBeforePublish={(workspace) => flushPendingWorkspaceSave(workspace.id)}
        onPublished={async () => {
          await refreshWorkspaceList();
        }}
      />
      {selectedWorkspace && provenanceFileId !== null && (
        <FileProvenanceDialog
          isOpen
          workspaceId={selectedWorkspace.id}
          fileId={provenanceFileId}
          onOpenChange={(open) => { if (!open) setProvenanceFileId(null); }}
        />
      )}
      <WorkspaceHistoryDialog
        open={historyWorkspaceTarget !== null}
        workspace={historyWorkspaceTarget}
        onClose={() => setHistoryWorkspaceTarget(null)}
        onViewVersion={handleViewPublishedVersion}
        onRestored={async () => {
          await refreshWorkspaceList();
          if (historyWorkspaceTarget) {
            await loadFilesForWorkspace(historyWorkspaceTarget.id, { includePrivateData: false });
          }
        }}
      />
      <WorkspaceConflictDialog
        open={draftSyncWorkspace !== null && draftSyncConflicts.length > 0}
        conflicts={draftSyncConflicts}
        busy={Boolean(draftSyncWorkspace) && syncingDraftWorkspaceId === draftSyncWorkspace?.id}
        error={draftSyncError}
        onClose={() => {
          setDraftSyncWorkspace(null);
          setDraftSyncConflicts([]);
          setDraftSyncError('');
        }}
        onConfirm={async (resolutions) => {
          if (!draftSyncWorkspace) return;
          await runDraftSync(draftSyncWorkspace, resolutions);
        }}
      />
      <WorkspaceWithdrawPublicationDialog
        open={withdrawWorkspaceTarget !== null}
        workspace={withdrawWorkspaceTarget}
        onClose={() => setWithdrawWorkspaceTarget(null)}
        onWithdrawn={async () => {
          await refreshWorkspaceList();
        }}
      />
    </ThemeProvider>
  );
}
