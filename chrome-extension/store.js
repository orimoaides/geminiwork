// 直近のキャプチャ結果を拡張内のIndexedDBに置く（サービスワーカーと結果ページで共有）。
function openDb() {
  return new Promise(function (resolve, reject) {
    var req = indexedDB.open('site-capture', 1);
    req.onupgradeneeded = function () { req.result.createObjectStore('kv'); };
    req.onsuccess = function () { resolve(req.result); };
    req.onerror = function () { reject(req.error); };
  });
}
function storePut(key, value) {
  return openDb().then(function (db) {
    return new Promise(function (resolve, reject) {
      var tx = db.transaction('kv', 'readwrite');
      tx.objectStore('kv').put(value, key);
      tx.oncomplete = function () { db.close(); resolve(); };
      tx.onerror = function () { db.close(); reject(tx.error); };
    });
  });
}
function storeGet(key) {
  return openDb().then(function (db) {
    return new Promise(function (resolve, reject) {
      var req = db.transaction('kv', 'readonly').objectStore('kv').get(key);
      req.onsuccess = function () { db.close(); resolve(req.result); };
      req.onerror = function () { db.close(); reject(req.error); };
    });
  });
}
