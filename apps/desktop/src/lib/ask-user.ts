/**
 * Ask a yes/no question and wait for the answer.
 *
 * Never test `window.confirm(...)` directly: inside Tauri the dialog plugin replaces it with an async
 * function, so its result is a Promise, always truthy, and the guarded action runs before anyone answers.
 * A dialog that cannot open counts as "no".
 */
export async function askUser(question: string): Promise<boolean> {
  try {
    return (await window.confirm(question)) === true;
  } catch {
    return false;
  }
}
