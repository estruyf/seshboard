/**
 * The remote app's entry: the RPC client, the line transport, the Noise handshake and framing, and the remote
 * contracts' types, without the zod schemas (the engine validates what the phone sends).
 */
export { createRpcClient, RpcError, type RpcClient, type ParamsOf, type ResultOf, type EventPayload } from './rpc.ts';
export { lineTransport, LineDecoder, type TextStream } from './lineTransport.ts';
export type { Transport, WireMessage } from './wire.ts';
export type * from './remote.ts';
export type { CompanionStatus } from './companion.ts';
export type { ApiRetry, BackgroundTask, Effort, ModelOption, PermissionDecision, PermissionMode, QueuedMessage, SendMode, StreamDelta } from './host.ts';
export type { UsageLimit, UsageSnapshot } from './usage.ts';
export type { RemoteLimitStanding } from './usageLimit.ts';
export { apiRetryLine } from './apiRetry.ts';
export { clockTime, limitKindName } from './queueStates.ts';
export { describeHours } from './triggers.ts';
export { backOnLine, triggerHoldLine, needsYouReason, OFF_CHOICES, offUntilFor, pausedByImport, untilClock, type OffChoice } from './automationSwitch.ts';
export { safeLocale } from './locale.ts';
export { continueList, type TextEdit } from './listContinue.ts';
export type { AskEvent, AskItem, AskThread, AskThreadList } from './sideQuestions.ts';
export { MAX_SIDE_QUESTION_LENGTH, threadTitle } from './sideQuestionConstants.ts';
export { AUTO_MODEL, AUTO_TIERS, tierLabel, type AutoTier } from './autoModel.ts';
export type { CatchUp, CatchUpNeedKind, CatchUpTests } from './catchUp.ts';
export * from './remoteConstants.ts';
export { branchOfBase, isBranchBase, type BranchBase, type WorktreeBase } from './worktreeBase.ts';
export { remoteBaseChoices, remoteBaseListed, remoteBaseName, remoteFreshBase, type RemoteBaseChoice } from './remoteWorktreeBase.ts';
export { APP_ICON_KEYS, appIconKey, DEFAULT_APP_ICON, remoteIconUrl, remoteManifestUrl, type AppIconKey } from './appIcons.ts';
export { COLOR_PATTERN } from './color.ts';
export { overlayShadow } from './themeShadow.ts';
export * from './remoteNoise.ts';
export * from './remoteChannel.ts';
export { checkRemoteSessions, unreadableLine, type CheckedSessions } from './remoteSessionsCheck.ts';
export { remoteOrchestratorOf, remoteOrchestratorOfWorker, remoteOverview, type RemoteOverviewGroup, type RemoteOverviewRow, type RemoteWorker } from './remoteOrchestrator.ts';
export { workersLine, WORKER_GROUPS, type WorkerState } from './orchestrator.ts';
export { parseBriefs, withoutBriefs, type Brief } from './sessionLinks.ts';
export { agentMessageSender, approvalNote, parseAgentMessage, type AgentMessageApproval, type AgentMessageView } from './agentMessage.ts';
export { parseCompanionReply, replyExcerpt, writeCompanionReply, type CompanionReply, type ReplyJob, type ReplyTarget } from './companionReply.ts';
export { companionNameError, MAX_COMPANION_NAME } from './companions.ts';
export { AVATAR_STATE_WORDS, avatarState, facePaint, faceSvg, faceSvgContent, isCompanionBody, isCompanionColor, COMPANION_COLORS, type AvatarState, type AvatarSize, type CompanionAppearance, type CompanionBody, type CompanionColor } from './companionFaces.ts';
export { readIndex } from './companionNotes.ts';
export { parseSessionUpdate, type SessionUpdateView } from './orchestrator.ts';
export { parseGithubBlocks, withoutContext, type GithubBlock } from './githubContext.ts';
export type { Pipeline, PipelineClaudeStep, PipelinePushStep, PipelineRunStatus, PipelineStep, PipelineStepStatus, PipelineWait, PushPreview, StepVerdict } from './pipelineSchema.ts';
export { mostUrgent, outOfRounds, roundOf, runProgress, sidebarTree, stepStateWord, stepTitle, type SidebarTree, type TreeRow, type TreeStatus } from './pipelines.ts';
export * from './pipelineView.ts';
export { gerund, toolStepLabel, type StepLabel } from './toolSteps.ts';
export { PROVIDER_NAMES, PROVIDER_SHORT_NAMES, agentName, midSentence, notWithYet, switchLosses, switchNotice, type ProviderFeature, type SessionProvider, type SwitchChoices, type SwitchLoss } from './providerConstants.ts';
export * from './triggerOrigin.ts';
export * from './skimMarks.ts';
export * from './sessionFileLinks.ts';
