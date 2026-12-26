# Changing the reference plan during a live refresh

27 December 2026 IST · Developer regression for #58 and #103

## What happened

In Edge, a planner dismissed the current reference, inspected Lean and confirmed **Set as reference** using the keyboard. The dialog closed and the plan remained a candidate. The test timed out waiting for the assignment response. The same symptom appeared in a shorter, isolated run. An automated test reproduced a way to lose both a reference change and a dismissal. When the live read started before the dialog finished closing, the handler discarded the confirmation without sending a request.

## Expected behaviour

The editor waits for the in-flight read and offers **Cancel change**. It sends the confirmed change once only if the current exercise, access, option, version, head, candidate status and reference flag still match. The request retains its original version precondition. A newer version, an access change, a failed read, cancellation or a wait of ten seconds stops the change. The user can review the latest state and decide again. Refreshing the page or returning to the exercise must never submit an earlier confirmation.

## How to repeat the check

Use a disposable exercise. Changing the reference changes the active planning record.

1. Sign in as an authorised planner. Open the current reference, choose **Dismiss option** and check the consequence text. Cancel must have initial focus.
2. Confirm using Enter. Return to **All options**, verify there is no current reference, and choose **Inspect Lean**.
3. Choose **Set as reference**, review the plan version and confirm using Enter. Verify one successful assignment request, the Reference indicator and the same plan version. Reopen the list and verify the selection.
4. Repeat with a live refresh pending. Changing the option version or leaving the exercise before that read settles must result in no assignment. Check cancellation and read failure separately. A later successful read must not revive a cancelled change.

The [component tests](../../frontend/src/app/dt/options/confirmation.spec.ts) control the timing of the live read. The [browser workflow](../../frontend/e2e/planning-resilience.spec.ts) uses the real authorised service. Run these from the frontend directory with the disposable test server and no external base URL.

    npm test -- --include=src/app/dt/options/confirmation.spec.ts
    npm run build
    npm run e2e -- e2e/planning-resilience.spec.ts --grep "Planner corrects invalid input" --repeat-each=3 --workers=1
