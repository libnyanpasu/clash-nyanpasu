'use strict';
'require baseclass';

// Host side of the embedded Clash Nyanpasu app: a fullscreen same-origin dialog
// around an <iframe>, and the versioned `postMessage` contract it speaks with
// the app. The app side is `createEmbedHostAdapter()` in `@nyanpasu/platform`;
// keep PROTOCOL_VERSION and MESSAGE_TYPES identical to its
// `LUCI_HOST_PROTOCOL_VERSION` and `LUCI_HOST_MESSAGE_TYPES`.

const PROTOCOL_VERSION = 1;

const MESSAGE_TYPES = {
  hello: 'nyanpasu:hello',
  init: 'nyanpasu:init',
  mounted: 'nyanpasu:mounted',
  close: 'nyanpasu:close',
  sessionExpired: 'nyanpasu:sessionExpired',
};

const APP_PATH = '/cgi-bin/luci/admin/services/nyanpasu/app';

// How long the app may take to report `mounted` before the dialog offers a way
// out. The dialog never closes by itself.
const ESCAPE_DELAY_MS = 8000;

function createNonce() {
  const bytes = new Uint8Array(16);
  const cryptoApi = window.crypto;
  if (cryptoApi && typeof cryptoApi.getRandomValues === 'function') {
    cryptoApi.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.prototype.map
    .call(bytes, function (byte) {
      return (byte < 16 ? '0' : '') + byte.toString(16);
    })
    .join('');
}

/**
 * Opens the app in a fullscreen dialog.
 *
 * options.sessionId       LuCI session id handed to the app on `hello`.
 * options.closeLabel      Text of the escape button.
 * options.onClose         Called after the dialog was closed.
 * options.onSessionExpired Called after the dialog was closed because the
 *                         app lost its session.
 *
 * Returns { close }, which closes the dialog and calls `onClose`.
 */
function open(options) {
  const nonce = createNonce();
  const previousOverflow = document.body.style.overflow;
  let finished = false;
  let escapeTimer = null;

  const iframe = E('iframe', {
    title: 'Clash Nyanpasu',
    style: 'width:100%;height:100%;border:0;',
  });

  const escapeButton = E(
    'button',
    {
      class: 'btn cbi-button cbi-button-negative',
      style: 'display:none;position:absolute;top:12px;right:12px;z-index:1;',
      click: function () {
        finish(options.onClose);
      },
    },
    options.closeLabel,
  );

  const overlay = E(
    'div',
    {
      style:
        'position:fixed;inset:0;z-index:99999;background:var(--background-color-high, #0f1115);',
    },
    [iframe, escapeButton],
  );

  const revealEscape = function () {
    escapeButton.style.display = 'block';
  };

  const onMessage = function (event) {
    if (
      !iframe.contentWindow ||
      event.source !== iframe.contentWindow ||
      event.origin !== window.location.origin ||
      !event.data ||
      typeof event.data !== 'object' ||
      event.data.version !== PROTOCOL_VERSION ||
      event.data.nonce !== nonce
    ) {
      return;
    }

    switch (event.data.type) {
      case MESSAGE_TYPES.hello:
        iframe.contentWindow.postMessage(
          {
            type: MESSAGE_TYPES.init,
            version: PROTOCOL_VERSION,
            nonce: nonce,
            sid: options.sessionId,
          },
          window.location.origin,
        );
        break;
      case MESSAGE_TYPES.mounted:
        clearTimeout(escapeTimer);
        escapeTimer = null;
        escapeButton.style.display = 'none';
        break;
      case MESSAGE_TYPES.close:
        finish(options.onClose);
        break;
      case MESSAGE_TYPES.sessionExpired:
        finish(options.onSessionExpired);
        break;
    }
  };

  function finish(callback) {
    if (finished) return;
    finished = true;
    window.removeEventListener('message', onMessage);
    clearTimeout(escapeTimer);
    escapeTimer = null;
    // Navigating away first lets the browser drop the app's JS realm now.
    iframe.src = 'about:blank';
    if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
    document.body.style.overflow = previousOverflow;
    if (typeof callback === 'function') callback();
  }

  window.addEventListener('message', onMessage);
  iframe.addEventListener('error', revealEscape);
  escapeTimer = setTimeout(revealEscape, ESCAPE_DELAY_MS);
  document.body.style.overflow = 'hidden';
  document.body.appendChild(overlay);
  iframe.src = (options.appPath || APP_PATH) + '?host=luci&nonce=' + nonce;

  return {
    close: function () {
      finish(options.onClose);
    },
  };
}

return baseclass.extend({
  PROTOCOL_VERSION: PROTOCOL_VERSION,
  MESSAGE_TYPES: MESSAGE_TYPES,
  APP_PATH: APP_PATH,
  ESCAPE_DELAY_MS: ESCAPE_DELAY_MS,
  createNonce: createNonce,
  open: open,
});
