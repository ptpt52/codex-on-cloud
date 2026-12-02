// The worker only attaches a window to an existing private tmux session.
export async function attachTerminalWindow(actions, id = 'main') {
  try { await actions('/terminal', { id }); }
  catch (error) {
    // A retiring xterm can outlive the first request. A 409 rejection means
    // the worker did not start a replacement. Leave uncertain outcomes alone.
    if (error.status !== 409 || error.outcome !== 'rejected') throw error;
    await new Promise(resolve => setTimeout(resolve, 100));
    await actions('/terminal', { id });
  }
}
