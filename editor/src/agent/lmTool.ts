import * as vscode from 'vscode';
import { DapBridge, ToolError } from './dap';
import { TOOL_NAME, ToolParams, dispatch } from './tool';

/**
 * Register the `4d_debug` tool with VS Code's Language Model Tools API so
 * Copilot's agent mode can call it directly — in-process, with no separate
 * server or transport. The tool runs in the extension host, so it can drive the
 * `vscode.debug` API and operate on the 4D debug session the developer already
 * has open.
 *
 * The tool's schema and descriptions live in `contributes.languageModelTools`
 * in package.json; here we only wire the invocation to {@link dispatch}.
 */
export function registerLanguageModelTool(context: vscode.ExtensionContext, bridge: DapBridge): void {
	// `lm.registerTool` is available from VS Code 1.95.
	if (typeof vscode.lm?.registerTool !== 'function') {
		return;
	}
	context.subscriptions.push(vscode.lm.registerTool<ToolParams>(TOOL_NAME, new FourDDebugTool(bridge)));
}

class FourDDebugTool implements vscode.LanguageModelTool<ToolParams> {
	constructor(private readonly bridge: DapBridge) {}

	async invoke(
		options: vscode.LanguageModelToolInvocationOptions<ToolParams>,
	): Promise<vscode.LanguageModelToolResult> {
		const params = options.input;
		if (!params || typeof params.action !== 'string') {
			return textResult('Missing required field: action');
		}
		try {
			return textResult(await dispatch(this.bridge, params));
		} catch (error) {
			const message =
				error instanceof ToolError ? error.message : `4d_debug ${params.action} failed: ${errorText(error)}`;
			return textResult(message);
		}
	}

	prepareInvocation(
		options: vscode.LanguageModelToolInvocationPrepareOptions<ToolParams>,
	): vscode.PreparedToolInvocation {
		return { invocationMessage: `4D debug: ${options.input?.action ?? 'run'}` };
	}
}

function textResult(text: string): vscode.LanguageModelToolResult {
	return new vscode.LanguageModelToolResult([new vscode.LanguageModelTextPart(text)]);
}

function errorText(error: unknown): string {
	if (error instanceof Error) {
		return error.message;
	}
	return typeof error === 'string' ? error : JSON.stringify(error);
}
