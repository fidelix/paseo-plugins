import { useSyncExternalStore } from "react";
import {
  EMPTY_ANSWER,
  countAnswered,
  getAnswer,
  selectQuestionChoice,
  setQuestionNote,
  type QuestionAnswer,
  type RoundAnswers,
} from "../shared/answers";
import type { GrillCardData, GrillOutputFormat, GrillQuestion } from "../shared/contract";

export interface LocalSubmittedRecord {
  readonly at: string;
  readonly answeredCount: number;
  readonly totalCount: number;
  readonly preview: string;
  readonly payload: string;
  /** What was sent, so "Answer again" starts from it instead of from nothing. */
  readonly answers?: RoundAnswers;
}

export interface AgentGrillState {
  /** Draft answers keyed by `roundId`. */
  readonly drafts: Readonly<Record<string, RoundAnswers>>;
  /** Round ID currently owning the composer attachment for this agent. */
  readonly activeDraftRoundId: string | null;
  /** Round IDs where the user manually removed the composer chip (don't fight them until next edit). */
  readonly detachedRounds: Readonly<Record<string, boolean>>;
  /** Locally submitted rounds (instant optimistic feedback before metadata settles). */
  readonly submitted: Readonly<Record<string, LocalSubmittedRecord>>;
  /** Latest rendered round metadata (used by the ComposerPill popover). */
  readonly roundsById: Readonly<Record<string, { readonly roundId: string; readonly roundLabel: string | null; readonly questions: readonly GrillQuestion[]; readonly timestampMs: number }>>;
  /** Newest round seen on this agent by message timestamp. */
  readonly newestRoundId: string | null;
  /** Session-level format override (initialized from settings when null). */
  readonly formatOverride: GrillOutputFormat | null;
  /** The question a `Q2` link asked to show, until its card takes it. */
  readonly focus: QuestionFocus | null;
}

export interface QuestionFocus {
  readonly roundId: string;
  readonly questionId: string;
}

const EMPTY_AGENT_STATE: AgentGrillState = {
  drafts: {},
  activeDraftRoundId: null,
  detachedRounds: {},
  submitted: {},
  roundsById: {},
  newestRoundId: null,
  formatOverride: null,
  focus: null,
};

const stateByAgent = new Map<string, AgentGrillState>();
const listenersByAgent = new Map<string, Set<() => void>>();

function agentKey(hostId: string, agentId: string): string {
  return `${hostId}:${agentId}`;
}

function getAgentState(key: string): AgentGrillState {
  return stateByAgent.get(key) ?? EMPTY_AGENT_STATE;
}

function updateAgentState(key: string, updater: (prev: AgentGrillState) => AgentGrillState): void {
  const prev = getAgentState(key);
  const next = updater(prev);
  if (next === prev) return;
  stateByAgent.set(key, next);
  const listeners = listenersByAgent.get(key);
  if (listeners) {
    for (const listener of listeners) listener();
  }
}

function subscribeAgent(key: string, listener: () => void): () => void {
  let set = listenersByAgent.get(key);
  if (!set) {
    set = new Set();
    listenersByAgent.set(key, set);
  }
  set.add(listener);
  return () => {
    set?.delete(listener);
    if (set && set.size === 0) listenersByAgent.delete(key);
  };
}

export function useAgentGrillState(hostId: string, agentId: string): AgentGrillState {
  const key = agentKey(hostId, agentId);
  return useSyncExternalStore(
    (listener) => subscribeAgent(key, listener),
    () => getAgentState(key),
    () => EMPTY_AGENT_STATE,
  );
}

let anyRound = false;
const firstRoundListeners = new Set<() => void>();

/** Runs `listener` once a round has been shown in this session, at once if one already was. */
export function onFirstRound(listener: () => void): () => void {
  if (anyRound) listener();
  else firstRoundListeners.add(listener);
  return () => firstRoundListeners.delete(listener);
}

/**
 * Asks the newest round with this question to show it. Null when the agent has no such question.
 * The returned function says whether a card took the request, and drops it if none did.
 */
export function requestQuestionFocus(agentId: string, questionId: string): (() => boolean) | null {
  for (const [key, state] of stateByAgent) {
    if (!key.endsWith(`:${agentId}`)) continue;
    const round = Object.values(state.roundsById)
      .filter((entry) => entry.questions.some((question) => question.id === questionId))
      .sort((a, b) => b.timestampMs - a.timestampMs)[0];
    if (!round) continue;
    const focus: QuestionFocus = { roundId: round.roundId, questionId };
    updateAgentState(key, (prev) => ({ ...prev, focus }));
    return () => {
      const taken = getAgentState(key).focus !== focus;
      if (!taken) updateAgentState(key, (prev) => ({ ...prev, focus: null }));
      return taken;
    };
  }
  return null;
}

export function takeQuestionFocus(hostId: string, agentId: string, focus: QuestionFocus): void {
  updateAgentState(agentKey(hostId, agentId), (prev) => (prev.focus === focus ? { ...prev, focus: null } : prev));
}

/** Registers a rendered round so the ComposerPill and older-round detection stay accurate. */
export function registerRenderedRound(
  hostId: string,
  agentId: string,
  round: GrillCardData,
  timestampMs: number,
): void {
  if (!anyRound) {
    anyRound = true;
    for (const listener of firstRoundListeners) listener();
    firstRoundListeners.clear();
  }
  const key = agentKey(hostId, agentId);
  updateAgentState(key, (prev) => {
    const existing = prev.roundsById[round.roundId];
    const sameMeta =
      existing &&
      existing.roundLabel === round.roundLabel &&
      existing.timestampMs === timestampMs &&
      existing.questions.length === round.questions.length &&
      existing.questions[existing.questions.length - 1]?.id === round.questions[round.questions.length - 1]?.id;

    let newestRoundId = prev.newestRoundId;
    const newestExisting = newestRoundId ? prev.roundsById[newestRoundId] : null;
    if (!newestExisting || timestampMs >= newestExisting.timestampMs) {
      newestRoundId = round.roundId;
    }

    if (sameMeta && newestRoundId === prev.newestRoundId) return prev;
    return {
      ...prev,
      newestRoundId,
      roundsById: {
        ...prev.roundsById,
        [round.roundId]: {
          roundId: round.roundId,
          roundLabel: round.roundLabel,
          questions: round.questions,
          timestampMs,
        },
      },
    };
  });
}

function setQuestionAnswer(
  hostId: string,
  agentId: string,
  roundId: string,
  questionId: string,
  transform: (current: QuestionAnswer) => QuestionAnswer,
): void {
  const key = agentKey(hostId, agentId);
  updateAgentState(key, (prev) => {
    const roundDraft = prev.drafts[roundId] ?? {};
    const current = getAnswer(roundDraft, questionId);
    const nextAnswer = transform(current);
    const nextRoundDraft: RoundAnswers = {
      ...roundDraft,
      [questionId]: nextAnswer,
    };
    const nextDetached = { ...prev.detachedRounds };
    delete nextDetached[roundId];
    return {
      ...prev,
      activeDraftRoundId: roundId,
      detachedRounds: nextDetached,
      drafts: {
        ...prev.drafts,
        [roundId]: nextRoundDraft,
      },
    };
  });
}

export function selectChoiceInStore(
  hostId: string,
  agentId: string,
  roundId: string,
  question: GrillQuestion,
  optionKey: string,
): void {
  setQuestionAnswer(hostId, agentId, roundId, question.id, (cur) => selectQuestionChoice(question, cur, optionKey));
}

export function setNoteInStore(
  hostId: string,
  agentId: string,
  roundId: string,
  questionId: string,
  note: string,
): void {
  setQuestionAnswer(hostId, agentId, roundId, questionId, (cur) => setQuestionNote(cur, note));
}

export function clearRoundDraftInStore(hostId: string, agentId: string, roundId: string): void {
  const key = agentKey(hostId, agentId);
  updateAgentState(key, (prev) => {
    const nextDrafts = { ...prev.drafts };
    delete nextDrafts[roundId];
    const nextDetached = { ...prev.detachedRounds };
    delete nextDetached[roundId];
    return {
      ...prev,
      activeDraftRoundId: prev.activeDraftRoundId === roundId ? null : prev.activeDraftRoundId,
      detachedRounds: nextDetached,
      drafts: nextDrafts,
    };
  });
}

export function setRoundDetachedInStore(hostId: string, agentId: string, roundId: string, detached: boolean): void {
  const key = agentKey(hostId, agentId);
  updateAgentState(key, (prev) => {
    if (Boolean(prev.detachedRounds[roundId]) === detached) return prev;
    const nextDetached = { ...prev.detachedRounds };
    if (detached) nextDetached[roundId] = true;
    else delete nextDetached[roundId];
    return {
      ...prev,
      activeDraftRoundId: detached ? prev.activeDraftRoundId : roundId,
      detachedRounds: nextDetached,
    };
  });
}

export function markRoundSubmittedInStore(
  hostId: string,
  agentId: string,
  roundId: string,
  record: LocalSubmittedRecord,
): void {
  const key = agentKey(hostId, agentId);
  updateAgentState(key, (prev) => {
    const nextDrafts = { ...prev.drafts };
    delete nextDrafts[roundId];
    const nextDetached = { ...prev.detachedRounds };
    delete nextDetached[roundId];
    return {
      ...prev,
      activeDraftRoundId: prev.activeDraftRoundId === roundId ? null : prev.activeDraftRoundId,
      detachedRounds: nextDetached,
      drafts: nextDrafts,
      submitted: {
        ...prev.submitted,
        [roundId]: { ...record, answers: prev.drafts[roundId] },
      },
    };
  });
}

/** Puts a sent round's answers back as a draft, unless the user already started a new one. */
export function reopenRoundInStore(hostId: string, agentId: string, roundId: string): void {
  updateAgentState(agentKey(hostId, agentId), (prev) => {
    const answers = prev.drafts[roundId] ?? prev.submitted[roundId]?.answers;
    if (!answers) return prev;
    const detachedRounds = { ...prev.detachedRounds };
    delete detachedRounds[roundId];
    return {
      ...prev,
      activeDraftRoundId: roundId,
      detachedRounds,
      drafts: { ...prev.drafts, [roundId]: answers },
    };
  });
}

export function setFormatOverrideInStore(hostId: string, agentId: string, format: GrillOutputFormat): void {
  const key = agentKey(hostId, agentId);
  updateAgentState(key, (prev) => {
    if (prev.formatOverride === format) return prev;
    return { ...prev, formatOverride: format };
  });
}

export function getActiveRoundDraftSummary(state: AgentGrillState): {
  readonly roundId: string;
  readonly roundLabel: string | null;
  readonly questions: readonly GrillQuestion[];
  readonly answers: RoundAnswers;
  readonly answeredCount: number;
} | null {
  const roundId = state.activeDraftRoundId ?? state.newestRoundId;
  if (!roundId) return null;
  const meta = state.roundsById[roundId];
  if (!meta) return null;
  const answers = state.drafts[roundId] ?? {};
  return {
    roundId,
    roundLabel: meta.roundLabel,
    questions: meta.questions,
    answers,
    answeredCount: countAnswered(meta.questions, answers),
  };
}

export function resetAnswerInStore(hostId: string, agentId: string, roundId: string, questionId: string): void {
  setQuestionAnswer(hostId, agentId, roundId, questionId, () => EMPTY_ANSWER);
}
