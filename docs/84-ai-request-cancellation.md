# Cancel an in-flight ChatGPT request

While CodeRoom is waiting for ChatGPT, the AI panel shows **Cancel request**. Clicking it asks the local server to abort the active model call for that signed-in CodeRoom session. The panel can also show the control after reopening because connection status includes whether the session has a running request. Disconnecting ChatGPT or signing out aborts that session's active request as well.

The server keeps one abort controller per active session and passes its signal to the Responses API request. It checks the canceled state after the provider responds, while reading events and before returning an explanation or queuing an edit. A canceled response cannot create a proposal, even if a transport does not stop immediately. The concurrency slot is released when the request settles. Cancellation does not return a request already sent to the provider to CodeRoom's 20-request allowance; the allowance counts attempted provider requests.

The cancel endpoint requires the same CodeRoom session and workspace membership as the request. It cannot cancel another user's request. A simulated two-user inference test verifies session-scoped cancellation, no answer or proposal from the canceled call, the other user's successful answer and slot release. Live provider behavior still needs testing with an eligible ChatGPT account.
