import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';

/** Default 4D DAP publication port used by the extension. */
const kPortNumber = 19815;

/** A user-facing failure whose message is safe to surface as the tool result. */
export class ToolError extends Error {}

/**
 * Bridge between the `4d_debug` language model tool and the 4D debug session
 * that lives in the VS Code UI.
 *
 * The tool never opens its own DAP connection. Instead it drives the *active*
 * `4d` debug session through {@link vscode.DebugSession.customRequest}, so the
 * agent and the developer share one session: breakpoints, stack and variables
 * all reflect what is on screen. A {@link vscode.DebugAdapterTracker} observes
 * the raw DAP traffic so the tool can default the thread/frame ids to wherever
 * the program is currently stopped.
 */
export class DapBridge {
	private lastStoppedThreadId: number | undefined;
	private topFrameId: number | undefined;

	register(context: vscode.ExtensionContext): void {
		context.subscriptions.push(
			vscode.debug.registerDebugAdapterTrackerFactory('4d', {
				createDebugAdapterTracker: () => ({
					onDidSendMessage: (message: unknown) => this.observe(message),
				}),
			}),
			vscode.debug.onDidTerminateDebugSession(() => this.clearStopState()),
		);
	}

	private observe(message: unknown): void {
		const m = message as { type?: string; event?: string; body?: { threadId?: number } };
		if (m.type !== 'event') {
			return;
		}
		if (m.event === 'stopped') {
			this.lastStoppedThreadId = m.body?.threadId ?? this.lastStoppedThreadId;
			this.topFrameId = undefined;
		} else if (m.event === 'continued' || m.event === 'exited' || m.event === 'terminated') {
			this.clearStopState();
		}
	}

	private clearStopState(): void {
		this.lastStoppedThreadId = undefined;
		this.topFrameId = undefined;
	}

	/** The active session, but only when it is a 4D one. */
	get session(): vscode.DebugSession | undefined {
		const session = vscode.debug.activeDebugSession;
		return session && session.type === '4d' ? session : undefined;
	}

	requireSession(): vscode.DebugSession {
		const session = this.session;
		if (!session) {
			throw new ToolError('No active 4D debug session. Use action "attach" or "launch" first.');
		}
		return session;
	}

	/** Send a raw DAP request to the active 4D session. */
	async request<T = unknown>(command: string, args?: unknown): Promise<T> {
		return (await this.requireSession().customRequest(command, args)) as T;
	}

	rememberTopFrame(frameId: number | undefined): void {
		this.topFrameId = frameId;
	}

	/** Resolve the thread to act on: caller value, else the stopped thread, else
	 *  the first reported thread. Throws if the program exposes no threads. */
	async resolveThreadId(explicit?: number): Promise<number> {
		if (explicit !== undefined) {
			return explicit;
		}
		if (this.lastStoppedThreadId !== undefined) {
			return this.lastStoppedThreadId;
		}
		const response = await this.request<{ threads?: Array<{ id: number }> }>('threads');
		const first = response.threads?.[0]?.id;
		if (first === undefined) {
			throw new ToolError('No thread available. Is the program running and paused?');
		}
		return first;
	}

	/** Resolve the stack frame for scope/eval: caller value, else the remembered
	 *  top frame, else the top frame of the current thread. */
	async resolveFrameId(explicit?: number, threadId?: number): Promise<number | undefined> {
		if (explicit !== undefined) {
			return explicit;
		}
		if (this.topFrameId !== undefined) {
			return this.topFrameId;
		}
		if (this.lastStoppedThreadId === undefined && threadId === undefined) {
			return undefined;
		}
		const thread = threadId ?? this.lastStoppedThreadId;
		const response = await this.request<{ stackFrames?: Array<{ id: number }> }>('stackTrace', {
			threadId: thread,
			startFrame: 0,
			levels: 1,
		});
		const frameId = response.stackFrames?.[0]?.id;
		this.topFrameId = frameId;
		return frameId;
	}
}

/** The workspace folder to resolve paths and configs against. */
export function pickFolder(folderParam?: string): vscode.WorkspaceFolder | undefined {
	if (folderParam) {
		const match = vscode.workspace.workspaceFolders?.find(
			f => f.uri.fsPath === folderParam || f.name === folderParam,
		);
		if (match) {
			return match;
		}
	}
	const active = vscode.window.activeTextEditor?.document.uri;
	if (active) {
		const owner = vscode.workspace.getWorkspaceFolder(active);
		if (owner) {
			return owner;
		}
	}
	return vscode.workspace.workspaceFolders?.[0];
}

/** Resolve a possibly-relative source path against the workspace folder. */
export function resolvePath(file: string, folder: vscode.WorkspaceFolder | undefined): string {
	if (path.isAbsolute(file)) {
		return file;
	}
	const base = folder?.uri.fsPath ?? process.cwd();
	return path.resolve(base, file);
}

/** Read the 4D DAP port from the project settings (publication_port + 2), as the
 *  extension's configuration provider does; falls back to the default port. */
export function computePort(folderPath: string | undefined): number {
	if (!folderPath) {
		return kPortNumber;
	}
	const settingsPath = path.join(folderPath, 'Project/Sources/settings.4DSettings');
	if (!fs.existsSync(settingsPath)) {
		return kPortNumber;
	}
	const match = fs.readFileSync(settingsPath, 'utf8').match(/publication_port\s*=\s*"(\d+)"/i);
	return match ? parseInt(match[1], 10) + 2 : kPortNumber;
}

/** Default project file path for a workspace folder, matching the launch snippet. */
export function defaultProject(folder: vscode.WorkspaceFolder): string {
	return path.join(folder.uri.fsPath, 'Project', `${folder.name}.4DProject`);
}
