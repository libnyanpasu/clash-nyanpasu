//! The application windows.

nyanpasu_rpc::namespace!(expose = []);

// An inter-window message carries an arbitrary payload and belongs to the desktop shell.
nyanpasu_rpc::resource!(event "window-message-event", targets = [desktop], capabilities(window), sensitive);

// Which pages are in windows of their own; only the desktop shell has windows.
nyanpasu_rpc::resource!(event "detached-sections-changed-event", targets = [desktop], capabilities(window));
