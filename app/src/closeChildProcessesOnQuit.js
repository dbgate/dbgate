// Child processes of the API (DB connections, query sessions) must close their connections before DbGate exits,
// eg. SQLite checkpoints its WAL file on close (issue #1643). On Windows, children are killed together with
// the Electron process, so they are asked to close before the app quits.
module.exports = function closeChildProcessesOnQuit(app, getCloseAllChildProcesses, { timeoutMs = 5000 } = {}) {
  // closing in progress (shared by before-quit and applyUpdate)
  let closePromise = null;
  // the closing in progress still allows the API to start new child processes (applyUpdate)
  let closeAllowsNewProcesses = false;
  // a quit is waiting for the child processes to close
  let quitScheduled = false;
  // child processes were closed for this quit, further before-quit events pass through
  let quitAllowed = false;

  // resolves when child processes are closed, or after timeoutMs; never rejects
  // options are passed to closeAllChildProcesses, eg. { preventNewProcesses: false } before installing an update,
  // which might not quit the app
  function closeChildProcesses(options = undefined) {
    if (!closePromise) {
      closeAllowsNewProcesses = options?.preventNewProcesses === false;
      let timer;
      const timeout = new Promise(resolve => {
        timer = setTimeout(resolve, timeoutMs);
      });
      const closing = Promise.resolve().then(() => {
        const closeAll = getCloseAllChildProcesses();
        if (!closeAll) return null;
        return options ? closeAll(undefined, options) : closeAll();
      });
      closePromise = Promise.race([closing, timeout])
        .catch(err => {
          console.error('Error closing child processes', err);
        })
        .finally(() => {
          clearTimeout(timer);
          closePromise = null;
        });
    }
    return closePromise;
  }

  app.on('before-quit', event => {
    if (quitAllowed) return;
    event.preventDefault();
    if (quitScheduled) return;
    quitScheduled = true;
    // closing started by applyUpdate (which still allows new processes) - wait for it and close again,
    // so that no child process started in between is killed with the app
    const closing =
      closePromise && closeAllowsNewProcesses ? closePromise.then(() => closeChildProcesses()) : closeChildProcesses();
    let timer;
    const timeout = new Promise(resolve => {
      timer = setTimeout(resolve, timeoutMs);
    });
    Promise.race([closing, timeout]).then(() => {
      clearTimeout(timer);
      quitAllowed = true;
      app.quit();
    });
  });

  return { closeChildProcesses };
};
