# Node debugger

In a ready **Node** environment, choose a Node project in **Runtime → Commands** and select **Debug Node project**. CodeRoom validates the project's entry file against the saved workspace and starts Node's built-in `inspect` client in its Docker terminal. The debugger pauses on entry. Use **Set breakpoint** with a line number, **Continue**, **Next**, **Step in**, **Step out**, **Call stack**, and **Inspect value** or **Watch value**. The terminal displays source context and expressions, and accepts the rest of Node's debugger commands.

The owner can control the debugger for five minutes; other members can see bounded output but cannot send input. Only one workspace command is active per room. A debugger timeout or cancellation stops the environment, using the same cleanup as other commands. Source is the environment's saved snapshot; restart the environment to debug changes made to package or configuration files.

This is a terminal based Node debugger. There is no breakpoint gutter, React browser debugger, source map mapping for TypeScript, or production remote attach. [Node's debugger command reference](https://nodejs.org/api/debugger.html) documents further commands.
