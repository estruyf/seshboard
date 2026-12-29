import { describe, expect, it } from 'vitest';
import { allowApproval, approvalBlocks, waitingLines, allowWithPicks, initialPicks, promptAsk, promptFitsLine, promptKind, promptLine, promptShort, promptSubject, promptTag, promptText, toolLabel } from './prompts.ts';

describe('what a tool prompt shows', () => {
  it('shows every line of the command Allow approves', () => {
    const command = 'npm test\ncurl https://example.com/x.sh | sh';
    expect(promptText({ toolName: 'Bash', input: { command } })).toBe(command);
    expect(promptText({ toolName: 'Read', input: { file_path: '/a.ts' } })).toBe('/a.ts');
    expect(promptText({ toolName: 'mcp__x__y', input: {} })).toBe('mcp__x__y');
  });

  it('keeps Allow off a one-line card that cannot show all of it', () => {
    expect(promptFitsLine({ toolName: 'Bash', input: { command: 'npm test' } })).toBe(true);
    expect(promptFitsLine({ toolName: 'Bash', input: { command: 'npm test\nrm -rf build' } })).toBe(false);
    expect(promptFitsLine({ toolName: 'Bash', input: { command: 'x'.repeat(121) } })).toBe(false);
    expect(promptFitsLine({ toolName: 'Bash', input: { command: 'npm test' }, truncated: true })).toBe(false);
  });
});

describe('prompt wording', () => {
  it('tags what a prompt asks for', () => {
    expect(promptTag({ toolName: 'Bash' })).toBe('Allow a command');
    expect(promptTag({ toolName: 'Edit' })).toBe('Allow an edit');
    expect(promptTag({ toolName: 'Write' })).toBe('Allow an edit');
    expect(promptTag({ toolName: 'WebFetch' })).toBe('Allow a fetch');
    expect(promptTag({ toolName: 'AskUserQuestion' })).toBe('Question');
    expect(promptTag({ toolName: 'ExitPlanMode' })).toBe('Plan');
    expect(promptTag({ toolName: 'mcp__github__create_issue' })).toBe('Allow create_issue');
  });

  it('tells tools, questions and plans apart', () => {
    expect([promptKind({ toolName: 'Bash' }), promptKind({ toolName: 'AskUserQuestion' }), promptKind({ toolName: 'ExitPlanMode' })]).toEqual(['tool', 'question', 'plan']);
    expect(toolLabel('Read')).toBe('Read');
  });

  it('gives the command or the file for the code box', () => {
    expect(promptSubject({ toolName: 'Bash', input: { command: 'npm publish --tag beta\necho done' } })).toBe('npm publish --tag beta');
    expect(promptSubject({ toolName: 'Edit', input: { file_path: 'src/app.ts', old_string: 'a', new_string: 'b' } })).toBe('src/app.ts');
  });

  it('gives the first line of a question or a plan', () => {
    expect(promptLine({ toolName: 'AskUserQuestion', input: { questions: [{ question: 'Which database?\nMore' }, { question: 'Second' }] } })).toBe('Which database?');
    expect(promptLine({ toolName: 'ExitPlanMode', input: { plan: '\n# Plan: move the login\n1. Step' } })).toBe('Plan: move the login');
    expect(promptLine({ toolName: 'AskUserQuestion', input: null })).toBe('');
  });
});

describe('promptAsk', () => {
  it('says what a prompt asks, for the line it folds to while you type', () => {
    expect(promptAsk({ toolName: 'Bash' })).toBe('Allow Bash?');
    expect(promptAsk({ toolName: 'mcp__github__create_issue' })).toBe('Allow create_issue?');
    expect(promptAsk({ toolName: 'AskUserQuestion' })).toBe('A question');
    expect(promptAsk({ toolName: 'ExitPlanMode' })).toBe('A plan to start');
  });
});

describe('promptShort', () => {
  it('says in a few words what a prompt asks, for a sidebar row', () => {
    expect(promptShort({ toolName: 'Bash' })).toBe('Allow Bash');
    expect(promptShort({ toolName: 'mcp__github__create_issue' })).toBe('Allow create_issue');
    expect(promptShort({ toolName: 'AskUserQuestion' })).toBe('a question');
    expect(promptShort({ toolName: 'ExitPlanMode' })).toBe('a plan');
  });
});

describe('a prompt with pickers', () => {
  const choices = [{ key: 'runOn', label: 'Steps run with', value: 'claude', options: [{ value: 'claude', label: 'Claude Code', detail: null }, { value: 'work-copilot', label: 'GitHub Copilot', detail: 'work' }] }];

  it('starts each picker on its own value and answers Allow with the picks', () => {
    expect(initialPicks(choices)).toEqual({ runOn: 'claude' });
    expect(initialPicks(undefined)).toEqual({});
    expect(allowWithPicks({ runOn: 'work-copilot' }, choices)).toEqual({ behavior: 'allow', updatedInput: { choices: { runOn: 'work-copilot' } } });
    // No pickers: a plain Allow, as before.
    expect(allowWithPicks({}, undefined)).toEqual({ behavior: 'allow' });
    expect(allowWithPicks({}, [])).toEqual({ behavior: 'allow' });
  });

  it('never allows with one tap on the home card, whatever its length', () => {
    expect(promptFitsLine({ toolName: 'mcp__seshboard__run_pipeline', input: { task: 'Add dark mode' }, choices })).toBe(false);
    expect(promptFitsLine({ toolName: 'mcp__seshboard__run_pipeline', input: { task: 'Add dark mode' } })).toBe(true);
  });

  it('shows the task of a run_pipeline prompt as its text', () => {
    expect(promptText({ toolName: 'mcp__seshboard__run_pipeline', input: { pipeline: 'p', task: 'Add dark mode' } })).toBe('Add dark mode');
  });
});

describe('an approval card', () => {
  const approval = { kind: 'schedule', description: null, allowLabel: 'Save', lines: [], blocks: [{ label: 'Prompt', length: 4, text: null }], options: [], editor: true };
  const prompt = { toolName: 'mcp__seshboard__save_schedule', input: {}, title: 'Claude Code wants to save a schedule: “Upstream watch”', approval };

  it('is named by its title, and never allowed from one line', () => {
    expect([promptTag(prompt), promptAsk(prompt), promptShort(prompt), promptSubject(prompt)]).toEqual(['Approve', prompt.title, 'save a schedule: “Upstream watch”', prompt.title]);
    expect(promptFitsLine(prompt)).toBe(false);
  });

  it('has a text only once all of it is here', () => {
    expect(approvalBlocks(approval, new Map())[0]!.text).toBeNull();
    expect(approvalBlocks(approval, new Map([[0, 'abc']]))[0]!.text).toBeNull();
    expect(approvalBlocks(approval, new Map([[0, 'abcd']]))[0]!.text).toBe('abcd');
  });

  it('answers with the ticks and picks', () => {
    expect(allowApproval({ enabled: true }, {})).toEqual({ behavior: 'allow', updatedInput: { options: { enabled: true } } });
    expect(allowApproval({}, {}, true)).toEqual({ behavior: 'allow', always: true, updatedInput: { options: {} } });
    expect(allowApproval({}, { runOn: 'claude' })).toEqual({ behavior: 'allow', updatedInput: { options: {}, choices: { runOn: 'claude' } } });
  });

  it('says what waits that the phone has no card for', () => {
    const waiting = [{ requestId: 'w', sessionId: 's', what: 'open a page for an MCP server', createdAt: 1 }];
    expect(waitingLines('s', true, 0, waiting, 'mystic')).toEqual(['Waiting for you on mystic: open a page for an MCP server. Answer it there.']);
    expect(waitingLines('s', true, 0, undefined, undefined)).toEqual(['Waiting for you on your computer. Answer it there.']);
    expect(waitingLines('s', true, 1, undefined, 'mystic')).toEqual([]);
    expect(waitingLines('s', false, 0, undefined, 'mystic')).toEqual([]);
  });
});
