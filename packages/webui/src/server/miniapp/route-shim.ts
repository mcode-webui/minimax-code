// The page half of the shared-port routing contract.
//
// Every Mini App is published on one port, so the proxy can no longer tell
// whose request it is by the port it arrived on. A Mini App's own page asks
// its server for root-absolute paths — `/api/…`, `/styles.css` — because
// that is how it was written against its own origin, and those paths reach the
// shared port without saying whose they are.
//
// So the page says so itself. This shim is injected into every document the
// proxy serves, before the page's own scripts run:
//
//   * it stamps the Mini App's name on the requests the page makes, so the
//     proxy can route a request that names no path prefix;
//   * it names the Mini App in a socket URL, where a header cannot travel;
//   * it namespaces the page's own storage, because Mini Apps that used to have
//     an origin each now share one.
//
// The shim never fails the page: a browser that refuses one of these
// replacements keeps the behaviour it had.

import { WEBUI_MINIAPP_BRIDGE_TITLE_EVENT } from "../../shared/contracts/miniapp-host.js";

/**
 * The header a page's own requests carry, naming the Mini App they belong to.
 *
 * A header rather than a path, because a Mini App's paths are its own: the
 * page asks for `/api/bootstrap`, and the proxy has to answer with that
 * Mini App's server.
 */
export const MINIAPP_ROUTE_HEADER = "x-mcode-miniapp-route";

/**
 * The query parameter a socket URL carries, naming the Mini App it belongs to.
 *
 * A WebSocket handshake carries no header this shim could set, so the name
 * travels in the URL instead. The proxy consumes it and never forwards it.
 */
export const MINIAPP_ROUTE_PARAM = "mcode_route";

/**
 * The path segment a Mini App is served under.
 *
 * The same segment the proxy routes on and the bridge script is served under,
 * so the two cannot disagree.
 */
export function miniAppRouteSegment(pluginId: string): string {
  return encodeURIComponent(pluginId);
}

/**
 * The shim a Mini App's document runs before its own scripts.
 *
 * A string rather than a file: the proxy injects it into a document, and a
 * bundler that resolved it as a module would give it a module's scope instead
 * of the page's.
 */
export function miniAppRouteShim(
  pluginId: string,
  options: { readonly perAppOrigin?: boolean } = {},
): string {
  if (options.perAppOrigin) {
    // On a per-app hostname origin the browser itself isolates storage,
    // cookies, workers and DOM. Wrapping those APIs would only make the page
    // see a false shared-origin model (and would hide its own real origin).
    // Keep the page identity and title reporting the host reads.
    return `(function () {
  "use strict";
  var PLUGIN = ${JSON.stringify(pluginId)};
  var TITLE_EVENT = ${JSON.stringify(WEBUI_MINIAPP_BRIDGE_TITLE_EVENT)};
  window.__mcodeMiniAppPlugin = PLUGIN;
  var lastTitle = "";
  function reportTitle() {
    try {
      if (typeof window.parent === "undefined" || window.parent === window) return;
      var raw = typeof document.title === "string" ? document.title.trim().slice(0, 256) : "";
      if (raw === lastTitle) return;
      lastTitle = raw;
      window.parent.postMessage({ type: TITLE_EVENT, title: raw }, "*");
    } catch (error) {
      // A page that cannot reach its host keeps its own title.
    }
  }
  try {
    if (typeof document !== "undefined") {
      if (document.readyState !== "loading") reportTitle();
      if (document.documentElement && typeof MutationObserver === "function") {
        new MutationObserver(reportTitle).observe(document.documentElement, {
          subtree: true,
          childList: true,
          characterData: true,
        });
        reportTitle();
      } else if (typeof document.addEventListener === "function") {
        document.addEventListener("DOMContentLoaded", reportTitle, { once: true });
      }
    }
  } catch (error) {
    // A page whose document cannot be observed keeps its own title.
  }
})();
`;
  }
  return `(function () {
  "use strict";
  var PLUGIN = ${JSON.stringify(pluginId)};
  var ROUTE_HEADER = ${JSON.stringify(MINIAPP_ROUTE_HEADER)};
  var ROUTE_PARAM = ${JSON.stringify(MINIAPP_ROUTE_PARAM)};
  var TITLE_EVENT = ${JSON.stringify(WEBUI_MINIAPP_BRIDGE_TITLE_EVENT)};
  var STORAGE_PREFIX = "mcode.miniapp." + PLUGIN + ".";
  // The same prefix the proxy gives the Mini App's cookies. Unlike storage,
  // cookies live in one jar for the whole origin, so the page must never read
  // another app's names through document.cookie.
  var COOKIE_PREFIX = "mcode." + encodeURIComponent(PLUGIN) + ".";
  window.__mcodeMiniAppPlugin = PLUGIN;
  var lastTitle = "";
  function reportTitle() {
    try {
      if (typeof window.parent === "undefined" || window.parent === window) return;
      var raw = typeof document.title === "string" ? document.title.trim().slice(0, 256) : "";
      if (raw === lastTitle) return;
      lastTitle = raw;
      window.parent.postMessage({ type: TITLE_EVENT, title: raw }, "*");
    } catch (error) {
      // A page that cannot reach its host keeps its own title.
    }
  }
  try {
    if (typeof document !== "undefined") {
      if (document.readyState !== "loading") reportTitle();
      if (document.documentElement && typeof MutationObserver === "function") {
        new MutationObserver(reportTitle).observe(document.documentElement, {
          subtree: true,
          childList: true,
          characterData: true,
        });
        reportTitle();
      } else if (typeof document.addEventListener === "function") {
        document.addEventListener("DOMContentLoaded", reportTitle, { once: true });
      }
    }
  } catch (error) {
    // A page whose document cannot be observed keeps its own title.
  }
  function href() {
    if (typeof window === "undefined" || !window.location) return undefined;
    return window.location.href;
  }
  function sameHost(url) {
    var base = href();
    if (!base) return false;
    try {
      return new URL(String(url), base).host === window.location.host;
    } catch (error) {
      return false;
    }
  }
  function withRouteParam(url) {
    var base = href();
    if (!base) return url;
    try {
      var parsed = new URL(String(url), base);
      if (parsed.host !== window.location.host) return url;
      parsed.searchParams.set(ROUTE_PARAM, PLUGIN);
      return parsed.toString();
    } catch (error) {
      return url;
    }
  }
  try {
    if (typeof window.fetch === "function" && typeof Headers === "function") {
      var realFetch = window.fetch;
      window.fetch = function (input, init) {
        try {
          var url =
            typeof input === "string"
              ? input
              : input && typeof input.url === "string"
                ? input.url
                : "";
          if (url && sameHost(url)) {
            // Preserve the request's own headers when init does not carry any,
            // and always overwrite the route header: a page must not be able to
            // name another Mini App on the shared listener.
            var inherited =
              init && init.headers !== undefined
                ? init.headers
                : input && typeof input === "object" && input.headers
                  ? input.headers
                  : undefined;
            var headers = new Headers(inherited || undefined);
            headers.set(ROUTE_HEADER, PLUGIN);
            if (init) {
              var next = {};
              for (var key in init) {
                if (Object.prototype.hasOwnProperty.call(init, key)) next[key] = init[key];
              }
              next.headers = headers;
              init = next;
            } else {
              init = { headers: headers };
            }
          }
        } catch (error) {
          // An input this shim cannot read goes out unchanged.
        }
        return realFetch.call(window, input, init);
      };
    }
  } catch (error) {
    // A browser that refuses the replacement keeps the one it had.
  }
  try {
    if (typeof window.XMLHttpRequest === "function") {
      var prototype = window.XMLHttpRequest.prototype;
      var realOpen = prototype.open;
      prototype.open = function () {
        var result = realOpen.apply(this, arguments);
        try {
          if (sameHost(arguments[1])) this.setRequestHeader(ROUTE_HEADER, PLUGIN);
        } catch (error) {
          // The request is already open, or the page is not asking this origin.
        }
        return result;
      };
    }
  } catch (error) {
    // A browser that refuses the replacement keeps the one it had.
  }
  try {
    if (typeof window.WebSocket === "function") {
      var RealWebSocket = window.WebSocket;
      var WrappedWebSocket = function (url, protocols) {
        var target = withRouteParam(url);
        if (protocols === undefined) return new RealWebSocket(target);
        return new RealWebSocket(target, protocols);
      };
      WrappedWebSocket.prototype = RealWebSocket.prototype;
      WrappedWebSocket.CONNECTING = RealWebSocket.CONNECTING;
      WrappedWebSocket.OPEN = RealWebSocket.OPEN;
      WrappedWebSocket.CLOSING = RealWebSocket.CLOSING;
      WrappedWebSocket.CLOSED = RealWebSocket.CLOSED;
      Object.defineProperty(window, "WebSocket", {
        value: WrappedWebSocket,
        configurable: true,
        writable: true,
      });
    }
  } catch (error) {
    // A browser that refuses the replacement keeps the one it had.
  }
  try {
    if (typeof window.EventSource === "function") {
      var RealEventSource = window.EventSource;
      var WrappedEventSource = function (url, config) {
        var target = withRouteParam(url);
        if (config === undefined) return new RealEventSource(target);
        return new RealEventSource(target, config);
      };
      WrappedEventSource.prototype = RealEventSource.prototype;
      Object.defineProperty(window, "EventSource", {
        value: WrappedEventSource,
        configurable: true,
        writable: true,
      });
    }
  } catch (error) {
    // A browser that refuses the replacement keeps the one it had.
  }
  try {
    if (window.navigator && typeof window.navigator.sendBeacon === "function") {
      var realBeacon = window.navigator.sendBeacon;
      window.navigator.sendBeacon = function (url, data) {
        return realBeacon.call(window.navigator, withRouteParam(url), data);
      };
    }
  } catch (error) {
    // A browser that refuses the replacement keeps the one it had.
  }
  function scopedStorage(real) {
    function names() {
      var out = [];
      for (var index = 0; index < real.length; index += 1) {
        var name = real.key(index);
        if (typeof name === "string" && name.indexOf(STORAGE_PREFIX) === 0) {
          out.push(name.slice(STORAGE_PREFIX.length));
        }
      }
      return out;
    }
    function scopedKey(key) {
      return STORAGE_PREFIX + String(key);
    }
    var target = {
      get length() {
        return names().length;
      },
      key: function (index) {
        var list = names();
        return index >= 0 && index < list.length ? list[index] : null;
      },
      getItem: function (key) {
        var value = real.getItem(scopedKey(key));
        return value === null ? null : value;
      },
      setItem: function (key, value) {
        real.setItem(scopedKey(key), String(value));
      },
      removeItem: function (key) {
        real.removeItem(scopedKey(key));
      },
      clear: function () {
        var list = names();
        for (var index = 0; index < list.length; index += 1) real.removeItem(scopedKey(list[index]));
      }
    };
    // A page that reads a key as a property, or lists the keys it holds, sees
    // what a native Storage would show it: its own keys, and no other Mini
    // App's.
    return new Proxy(target, {
      get: function (object, property) {
        if (property in object) return object[property];
        if (typeof property !== "string") return undefined;
        var value = real.getItem(scopedKey(property));
        return value === null ? undefined : value;
      },
      set: function (object, property, value) {
        if (property in object) {
          object[property] = value;
          return true;
        }
        real.setItem(scopedKey(property), String(value));
        return true;
      },
      has: function (object, property) {
        if (property in object) return true;
        if (typeof property !== "string") return false;
        return real.getItem(scopedKey(property)) !== null;
      },
      deleteProperty: function (object, property) {
        if (typeof property === "string") real.removeItem(scopedKey(property));
        return true;
      },
      ownKeys: function () {
        return names();
      },
      getOwnPropertyDescriptor: function (object, property) {
        if (typeof property !== "string") return undefined;
        if (names().indexOf(property) === -1) return undefined;
        return {
          value: real.getItem(scopedKey(property)),
          enumerable: true,
          configurable: true,
          writable: true,
        };
      }
    });
  }
  var storageNames = ["localStorage", "sessionStorage"];
  for (var storageIndex = 0; storageIndex < storageNames.length; storageIndex += 1) {
    try {
      var storageName = storageNames[storageIndex];
      var realStorage = window[storageName];
      if (realStorage) {
        Object.defineProperty(window, storageName, {
          value: scopedStorage(realStorage),
          configurable: true,
          writable: true,
        });
      }
    } catch (error) {
      // A browser that refuses the replacement keeps the shared storage.
    }
  }
  try {
    var realIdb = window.indexedDB;
    if (realIdb && typeof realIdb.open === "function") {
      var scopedIdb = {
        open: function (name, version) {
          if (version === undefined) return realIdb.open(STORAGE_PREFIX + String(name));
          return realIdb.open(STORAGE_PREFIX + String(name), version);
        },
        deleteDatabase: function (name) {
          return realIdb.deleteDatabase(STORAGE_PREFIX + String(name));
        },
        cmp: function (first, second) {
          return realIdb.cmp(first, second);
        }
      };
      if (typeof realIdb.databases === "function") {
        scopedIdb.databases = function () {
          return realIdb.databases().then(function (list) {
            return (list || []).filter(function (entry) {
              return entry && typeof entry.name === "string" &&
                entry.name.indexOf(STORAGE_PREFIX) === 0;
            }).map(function (entry) {
              var copy = {};
              for (var key in entry) {
                if (Object.prototype.hasOwnProperty.call(entry, key)) copy[key] = entry[key];
              }
              copy.name = copy.name.slice(STORAGE_PREFIX.length);
              return copy;
            });
          });
        };
      }
      Object.defineProperty(window, "indexedDB", {
        value: scopedIdb,
        configurable: true,
        writable: true,
      });
    }
  } catch (error) {
    // A browser that refuses the replacement keeps the shared storage.
  }
  try {
    var cookieDescriptor =
      (typeof Document !== "undefined" && Document.prototype
        ? Object.getOwnPropertyDescriptor(Document.prototype, "cookie")
        : undefined) || Object.getOwnPropertyDescriptor(document, "cookie");
    if (
      cookieDescriptor &&
      typeof cookieDescriptor.get === "function" &&
      typeof cookieDescriptor.set === "function"
    ) {
      Object.defineProperty(document, "cookie", {
        configurable: true,
        enumerable: true,
        get: function () {
          var raw = cookieDescriptor.get.call(document);
          if (!raw) return "";
          var parts = String(raw).split(";");
          var visible = [];
          for (var index = 0; index < parts.length; index += 1) {
            var part = parts[index].trim();
            if (!part) continue;
            var separator = part.indexOf("=");
            var name = separator < 0 ? part : part.slice(0, separator).trim();
            if (name.indexOf(COOKIE_PREFIX) !== 0) continue;
            visible.push(part.slice(COOKIE_PREFIX.length));
          }
          return visible.join("; ");
        },
        set: function (value) {
          var text = String(value);
          var first = text.split(";")[0];
          var rest = text.slice(first.length);
          var separator = first.indexOf("=");
          if (separator < 0) return;
          var rawName = first.slice(0, separator).trim();
          if (!rawName) return;
          var cookieValue = first.slice(separator + 1);
          // A browser refuses a renamed __Host-/__Secure- cookie (the same
          // limit the proxy's Set-Cookie rename has), so those stay shared on
          // this origin instead of silently disappearing.
          var name =
            rawName.indexOf("__Host-") === 0 || rawName.indexOf("__Secure-") === 0
              ? rawName
              : rawName.indexOf(COOKIE_PREFIX) === 0
                ? rawName
                : COOKIE_PREFIX + rawName;
          cookieDescriptor.set.call(document, name + "=" + cookieValue + rest);
        },
      });
    }
  } catch (error) {
    // A browser that refuses the replacement keeps the shared cookie jar.
  }
  try {
    var realCookieStore = window.cookieStore;
    if (realCookieStore) {
      var scopedCookieName = function (name) {
        var raw = String(name);
        return raw.indexOf(COOKIE_PREFIX) === 0 ? raw : COOKIE_PREFIX + raw;
      };
      var scopedCookieStore = {};
      if (typeof realCookieStore.get === "function") {
        scopedCookieStore.get = function (name) {
          return realCookieStore.get(scopedCookieName(name));
        };
      }
      if (typeof realCookieStore.getAll === "function") {
        scopedCookieStore.getAll = function (options) {
          return realCookieStore.getAll(options).then(function (list) {
            return (list || []).filter(function (cookie) {
              return cookie && typeof cookie.name === "string" &&
                cookie.name.indexOf(COOKIE_PREFIX) === 0;
            }).map(function (cookie) {
              var copy = {};
              for (var key in cookie) {
                if (Object.prototype.hasOwnProperty.call(cookie, key)) copy[key] = cookie[key];
              }
              copy.name = copy.name.slice(COOKIE_PREFIX.length);
              return copy;
            });
          });
        };
      }
      if (typeof realCookieStore.set === "function") {
        scopedCookieStore.set = function (options) {
          var next = {};
          for (var key in options) {
            if (Object.prototype.hasOwnProperty.call(options, key)) next[key] = options[key];
          }
          if (typeof next.name === "string") next.name = scopedCookieName(next.name);
          return realCookieStore.set(next);
        };
      }
      if (typeof realCookieStore.delete === "function") {
        scopedCookieStore.delete = function (name) {
          return realCookieStore.delete(scopedCookieName(name));
        };
      }
      Object.defineProperty(window, "cookieStore", {
        value: scopedCookieStore,
        configurable: true,
        writable: true,
      });
    }
  } catch (error) {
    // A browser that refuses the replacement keeps the shared cookie store.
  }
  try {
    var realCaches = window.caches;
    if (realCaches && typeof realCaches.open === "function") {
      var CACHE_PREFIX = STORAGE_PREFIX + "cache.";
      var scopedCacheName = function (name) {
        return CACHE_PREFIX + String(name);
      };
      var scopedCaches = {
        open: function (name) {
          return realCaches.open(scopedCacheName(name));
        },
        has: function (name) {
          return typeof realCaches.has === "function"
            ? realCaches.has(scopedCacheName(name))
            : realCaches.keys().then(function (list) {
                return (list || []).indexOf(scopedCacheName(name)) !== -1;
              });
        },
        delete: function (name) {
          return realCaches.delete(scopedCacheName(name));
        },
        keys: function () {
          return realCaches.keys().then(function (list) {
            return (list || []).filter(function (name) {
              return name.indexOf(CACHE_PREFIX) === 0;
            }).map(function (name) {
              return name.slice(CACHE_PREFIX.length);
            });
          });
        },
        match: function (request, options) {
          return scopedCaches.keys().then(function (names) {
            var chain = Promise.resolve(undefined);
            names.forEach(function (name) {
              chain = chain.then(function (current) {
                if (current !== undefined) return current;
                return realCaches.open(CACHE_PREFIX + name).then(function (cache) {
                  return cache.match(request, options);
                });
              });
            });
            return chain;
          });
        },
      };
      Object.defineProperty(window, "caches", {
        value: scopedCaches,
        configurable: true,
        writable: true,
      });
    }
  } catch (error) {
    // A browser that refuses the replacement keeps the shared cache storage.
  }
  try {
    var serviceWorker = window.navigator && window.navigator.serviceWorker;
    if (serviceWorker) {
      var refuseServiceWorker = function () {
        return Promise.reject(new Error("service_worker_unavailable"));
      };
      try {
        Object.defineProperty(serviceWorker, "register", {
          value: refuseServiceWorker,
          configurable: true,
          writable: true,
        });
      } catch (error) {
        serviceWorker.register = refuseServiceWorker;
      }
      try {
        Object.defineProperty(serviceWorker, "getRegistration", {
          value: function () {
            return Promise.resolve(undefined);
          },
          configurable: true,
          writable: true,
        });
      } catch (error) {
        serviceWorker.getRegistration = function () {
          return Promise.resolve(undefined);
        };
      }
      try {
        Object.defineProperty(serviceWorker, "getRegistrations", {
          value: function () {
            return Promise.resolve([]);
          },
          configurable: true,
          writable: true,
        });
      } catch (error) {
        serviceWorker.getRegistrations = function () {
          return Promise.resolve([]);
        };
      }
    }
  } catch (error) {
    // A browser that refuses the replacement keeps the shared Service Worker scope.
  }
  try {
    if (typeof window.BroadcastChannel === "function") {
      var RealBroadcastChannel = window.BroadcastChannel;
      var WrappedBroadcastChannel = function (name) {
        return new RealBroadcastChannel(STORAGE_PREFIX + "bc." + String(name));
      };
      WrappedBroadcastChannel.prototype = RealBroadcastChannel.prototype;
      Object.defineProperty(window, "BroadcastChannel", {
        value: WrappedBroadcastChannel,
        configurable: true,
        writable: true,
      });
    }
  } catch (error) {
    // A browser that refuses the replacement keeps the shared channels.
  }
})();
`;
}
