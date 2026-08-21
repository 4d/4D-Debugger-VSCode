# 4D-Debugger-VSCode

This extension developed by **[4D](https://www.4d.com/)** provides a debugger for the **[4D language](https://developer.4d.com/docs/Concepts/about)**.


## Quick start

1. Install the 4D Debugger extension in VS Code.
2. Declare your default 4D Server path in the Settings.
3. Open a 4D project folder and run a 4D method (.4dm) file.
4. Start debugging.

All 4D blog posts about this extension are available [here](https://blog.4d.com/tag/vscode/).

## Requirements

- The 4D Debugger extension can only be used with 4D Server 20 R8 or higher.
- The VS Code with 4D Debugger extension and 4D Server must be on the same machine. 
- No other debugger must be [attached to 4D Server](https://developer.4d.com/docs/Debugging/debugging-remote). 

## Configuration

The following properties can be set in the `launch.json` file for each project. 

### "attach" and "attach and run" properties

To execute some code on the currently launched 4D Server.

#### Required properties

|Property|Type|Description|Default|
|---|---|---|---|
|type	|text|	always "4d"	|"4d"|
|request|text|always "attach"|"attach"|
|name|text|can be "Attach" or "Attach and Run"||
|port|number|Port to connect to the 4D server|19815|

#### Optional properties

|Property|	Type|	Description	|Default|
|---|---|---|---|
|program|text|	The 4D Method To launch	|"${file}"|


### "launch" and "launch and run" properties

To launch the referenced 4D Server application before executing some code.

#### Required properties

|Property|Type|Description|Default|
|---|---|---|---|
|type	|text|	always "4d"	|"4d"|
|request|text|always "launch"|"launch"|
|name|text|can be "Launch" or "Launch and Run"||
|project|text|Absolute path to a 4D Project|"${workspaceFolder}/Project/${workspaceFolderBasename}.4DProject"|

**Note:** {workspaceFolder} and {workspaceFolderBasename} are automatically filled when a project is already opened. 

#### Optional properties

|Property|	Type|	Description	|Default|
|---|---|---|---|
|program|text|	The 4D Method To launch	|"${file}"|
|execArgs	|array	|Collection of arguments to the 4D Debugger|[]|
|exec|text|Absolute path to a 4D Server. Overrides the default path set in the Settings|""|
|port|number|Port to connect to the 4D server|19815|


## AI agents (Copilot)

The extension contributes a **language model tool**, **`4d_debug`**, so GitHub Copilot's agent mode can drive the 4D debugger. It operates on the 4D debug session currently active in VS Code — the same session you see, with the same breakpoints, stack and variables. In chat you can also reference it explicitly with `#4dDebug`.

The tool is action-based: pick an operation with the `action` field, the other fields are its arguments.

| Group | Actions |
|---|---|
| Session | `attach`, `launch`, `terminate`, `status` |
| Run code | `run_method`, `evaluate` |
| Execution | `continue`, `pause`, `step_over`, `step_in`, `step_out` |
| Inspect | `threads`, `stack_trace`, `scopes`, `variables` |
| Breakpoints | `set_breakpoint`, `remove_breakpoint`, `list_breakpoints` |

`attach`/`launch` reuse this extension's configuration (executable path, project, and the `port+2` rule), so an agent can start a session for the open workspace without knowing the port. When the program is paused, thread and frame ids default to the current stop location, so most inspect actions need no ids.

The tool runs in-process in the extension (no server), through VS Code's Language Model Tools API (requires VS Code 1.95 or higher). It is available to Copilot agent mode and other VS Code extensions, inside VS Code only.

## About Port number

The port number of the remote debugger cannot be modified directly; it is however the Application Server port+2. See [4D Server and port numbers](https://developer.4d.com/docs/settings/client-server#4d-server-and-port-numbers).

## Links

See the [VS Code debugger documentation](https://code.visualstudio.com/docs/editor/debugging)
