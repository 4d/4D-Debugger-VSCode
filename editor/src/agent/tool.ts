import * as vscode from 'vscode';
import * as path from 'path';
import {
	DapBridge,
	ToolError,
	computePort,
	defaultProject,
	pickFolder,
	resolvePath,
} from './dap';

/**
 * A SINGLE action-based tool: one `action` field selects the operation, the
 * remaining fields are its arguments. A debugger is numerous small operations
 * over one stateful session; one tool keeps the model's context flat and models
 * that single workflow.
 *
 * Only the subset of DAP that a 4D server actually implements is exposed
 * (evaluate/step/stack/scopes/variables/breakpoints) — the native-debugger
 * actions (memory, disassembly, instruction/data breakpoints, modules) are left
 * out. Breakpoints go through the VS Code breakpoint model so they also show up
 * in the editor gutter.
 */
export const TOOL_NAME = '4d_debug';

export const ACTIONS = [
	'status',
	'attach',
	'launch',
	'terminate',
	'run_method',
	'evaluate',
	'continue',
	'pause',
	'step_over',
	'step_in',
	'step_out',
	'threads',
	'stack_trace',
	'scopes',
	'variables',
	'set_breakpoint',
	'remove_breakpoint',
	'list_breakpoints',
] as const;

export type Action = (typeof ACTIONS)[number];

// The tool's model-facing description and JSON input schema live in
// `contributes.languageModelTools` in package.json (that is what VS Code hands
// to the model); keep the two in sync with the ToolParams shape below.
export interface ToolParams {
	action: Action;
	expression?: string;
	method?: string;
	context?: string;
	file?: string;
	line?: number;
	condition?: string;
	thread_id?: number;
	frame_id?: number;
	variables_reference?: number;
	levels?: number;
	program?: string;
	project?: string;
	exec?: string;
	port?: number;
	host?: string;
	folder?: string;
}

/** Run one `4d_debug` action and return a plain-text result. */
export async function dispatch(bridge: DapBridge, params: ToolParams): Promise<string> {
	switch (params.action) {
		case 'status':
			return statusText(bridge);
		case 'attach':
			return startSession(bridge, params, 'attach');
		case 'launch':
			return startSession(bridge, params, 'launch');
		case 'terminate': {
			const session = bridge.session;
			if (!session) {
				return 'No active 4D debug session to terminate.';
			}
			await vscode.debug.stopDebugging(session);
			return 'Debug session terminated.';
		}
		case 'run_method': {
			const name = methodName(params);
			const response = await bridge.request<EvaluateBody>('evaluate', { expression: name, context: 'repl' });
			return `Ran ${name}.` + (response.result ? `\nResult: ${response.result}` : '');
		}
		case 'evaluate': {
			if (!params.expression) {
				throw new ToolError('expression is required for evaluate');
			}
			const frameId = await bridge.resolveFrameId(params.frame_id);
			const response = await bridge.request<EvaluateBody>('evaluate', {
				expression: params.expression,
				context: params.context ?? 'repl',
				frameId,
			});
			return formatEvaluate(response);
		}
		case 'continue': {
			const threadId = await bridge.resolveThreadId(params.thread_id);
			await bridge.request('continue', { threadId });
			return 'Continued.';
		}
		case 'pause': {
			const threadId = await bridge.resolveThreadId(params.thread_id);
			await bridge.request('pause', { threadId });
			return 'Pause requested.';
		}
		case 'step_over':
			return step(bridge, params, 'next', 'Stepped over.');
		case 'step_in':
			return step(bridge, params, 'stepIn', 'Stepped in.');
		case 'step_out':
			return step(bridge, params, 'stepOut', 'Stepped out.');
		case 'threads': {
			const response = await bridge.request<{ threads?: DapThread[] }>('threads');
			return formatThreads(response.threads ?? []);
		}
		case 'stack_trace': {
			const threadId = await bridge.resolveThreadId(params.thread_id);
			const response = await bridge.request<{ stackFrames?: DapFrame[] }>('stackTrace', {
				threadId,
				startFrame: 0,
				levels: params.levels ?? 20,
			});
			const frames = response.stackFrames ?? [];
			bridge.rememberTopFrame(frames[0]?.id);
			return formatFrames(frames);
		}
		case 'scopes': {
			const frameId = await bridge.resolveFrameId(params.frame_id);
			if (frameId === undefined) {
				throw new ToolError('scopes needs a frame_id, or a paused program to default it from.');
			}
			const response = await bridge.request<{ scopes?: DapScope[] }>('scopes', { frameId });
			return formatScopes(response.scopes ?? []);
		}
		case 'variables': {
			if (params.variables_reference === undefined) {
				throw new ToolError('variables_reference is required for variables (get it from scopes or variables).');
			}
			const response = await bridge.request<{ variables?: DapVariable[] }>('variables', {
				variablesReference: params.variables_reference,
			});
			return formatVariables(response.variables ?? []);
		}
		case 'set_breakpoint':
			return setBreakpoint(params);
		case 'remove_breakpoint':
			return removeBreakpoint(params);
		case 'list_breakpoints':
			return listBreakpoints();
		default: {
			const exhaustive: never = params.action;
			throw new ToolError(`Unsupported action: ${String(exhaustive)}`);
		}
	}
}

// ---------------------------------------------------------------------------
// Session actions
// ---------------------------------------------------------------------------

async function startSession(bridge: DapBridge, params: ToolParams, request: 'attach' | 'launch'): Promise<string> {
	const folder = pickFolder(params.folder);
	if (!folder) {
		throw new ToolError('No workspace folder is open to start a 4D debug session in.');
	}
	const config: vscode.DebugConfiguration =
		request === 'attach'
			? {
					type: '4d',
					request: 'attach',
					name: '4D:Attach (agent)',
					port: params.port ?? computePort(folder.uri.fsPath),
					...(params.host ? { host: params.host } : {}),
					...(params.program ? { program: resolvePath(params.program, folder) } : {}),
			  }
			: {
					type: '4d',
					request: 'launch',
					name: '4D:Launch (agent)',
					project: params.project ?? defaultProject(folder),
					...(params.program ? { program: resolvePath(params.program, folder) } : {}),
					...(params.exec ? { exec: params.exec } : {}),
					execArgs: [],
			  };

	const started = await vscode.debug.startDebugging(folder, config);
	if (!started) {
		throw new ToolError(
			`Failed to ${request} the 4D debug session. Check the executable path (4D-Debugger.executable) and that 4D Server is reachable.`,
		);
	}
	return `${request === 'attach' ? 'Attached to' : 'Launched'} 4D debug session for "${folder.name}".`;
}

function statusText(bridge: DapBridge): string {
	const session = bridge.session;
	if (!session) {
		return 'No active 4D debug session.';
	}
	const cfg = session.configuration;
	const where = cfg.request === 'launch' ? `project ${cfg.project}` : `port ${cfg.port}${cfg.host ? ` on ${cfg.host}` : ''}`;
	return `Active 4D session "${session.name}" (${cfg.request}, ${where}).`;
}

function methodName(params: ToolParams): string {
	if (params.method) {
		return params.method;
	}
	if (params.expression) {
		return params.expression;
	}
	if (params.program) {
		return path.parse(params.program).name;
	}
	throw new ToolError('run_method needs "method" (a method name) or "program" (a .4dm path).');
}

async function step(bridge: DapBridge, params: ToolParams, command: string, done: string): Promise<string> {
	const threadId = await bridge.resolveThreadId(params.thread_id);
	await bridge.request(command, { threadId });
	return done;
}

// ---------------------------------------------------------------------------
// Breakpoints (through the VS Code model, so they show in the gutter)
// ---------------------------------------------------------------------------

function setBreakpoint(params: ToolParams): string {
	const { file, line } = requireFileLine(params);
	const location = new vscode.Location(vscode.Uri.file(file), new vscode.Position(line - 1, 0));
	const breakpoint = new vscode.SourceBreakpoint(location, true, params.condition);
	vscode.debug.addBreakpoints([breakpoint]);
	return `Breakpoint set at ${path.basename(file)}:${line}${params.condition ? ` when ${params.condition}` : ''}.`;
}

function removeBreakpoint(params: ToolParams): string {
	const { file, line } = requireFileLine(params);
	const matches = vscode.debug.breakpoints.filter(
		bp =>
			bp instanceof vscode.SourceBreakpoint &&
			bp.location.uri.fsPath === file &&
			bp.location.range.start.line === line - 1,
	);
	if (matches.length === 0) {
		return `No breakpoint at ${path.basename(file)}:${line}.`;
	}
	vscode.debug.removeBreakpoints(matches);
	return `Removed breakpoint at ${path.basename(file)}:${line}.`;
}

function listBreakpoints(): string {
	const source = vscode.debug.breakpoints.filter(
		(bp): bp is vscode.SourceBreakpoint => bp instanceof vscode.SourceBreakpoint,
	);
	if (source.length === 0) {
		return 'No breakpoints set.';
	}
	return source
		.map(bp => {
			const line = bp.location.range.start.line + 1;
			const cond = bp.condition ? ` when ${bp.condition}` : '';
			const off = bp.enabled ? '' : ' (disabled)';
			return `${bp.location.uri.fsPath}:${line}${cond}${off}`;
		})
		.join('\n');
}

function requireFileLine(params: ToolParams): { file: string; line: number } {
	if (!params.file || params.line === undefined) {
		throw new ToolError('file and line are required for this breakpoint action.');
	}
	return { file: resolvePath(params.file, pickFolder(params.folder)), line: params.line };
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

interface EvaluateBody {
	result?: string;
	type?: string;
	variablesReference?: number;
}
interface DapThread {
	id: number;
	name: string;
}
interface DapFrame {
	id: number;
	name: string;
	line?: number;
	source?: { name?: string; path?: string };
}
interface DapScope {
	name: string;
	variablesReference: number;
	expensive?: boolean;
}
interface DapVariable {
	name: string;
	value: string;
	type?: string;
	variablesReference?: number;
}

function formatEvaluate(body: EvaluateBody): string {
	const type = body.type ? ` (${body.type})` : '';
	const expand =
		body.variablesReference && body.variablesReference > 0
			? `\nExpand with action "variables", variables_reference ${body.variablesReference}.`
			: '';
	return `${body.result ?? '(no value)'}${type}${expand}`;
}

function formatThreads(threads: DapThread[]): string {
	if (threads.length === 0) {
		return 'No threads.';
	}
	return threads.map(t => `#${t.id} ${t.name}`).join('\n');
}

function formatFrames(frames: DapFrame[]): string {
	if (frames.length === 0) {
		return 'No stack frames (program is not paused).';
	}
	return frames
		.map(f => {
			const where = f.source?.name ? ` — ${f.source.name}:${f.line ?? '?'}` : '';
			return `[${f.id}] ${f.name}${where}`;
		})
		.join('\n');
}

function formatScopes(scopes: DapScope[]): string {
	if (scopes.length === 0) {
		return 'No scopes.';
	}
	return scopes
		.map(s => `${s.name}: variables_reference ${s.variablesReference}${s.expensive ? ' (expensive)' : ''}`)
		.join('\n');
}

function formatVariables(variables: DapVariable[]): string {
	if (variables.length === 0) {
		return '(no variables)';
	}
	return variables
		.map(v => {
			const type = v.type ? `: ${v.type}` : '';
			const expand = v.variablesReference && v.variablesReference > 0 ? ` [ref ${v.variablesReference}]` : '';
			return `${v.name}${type} = ${v.value}${expand}`;
		})
		.join('\n');
}
