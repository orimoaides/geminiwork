function start(mode) {
  var status = document.getElementById('status');
  document.getElementById('pc').disabled = true;
  document.getElementById('sp').disabled = true;
  status.textContent = '撮影中です。このままお待ちください…';
  chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
    if (!tabs || !tabs[0]) { status.textContent = '対象のタブが見つかりません。'; return; }
    chrome.runtime.sendMessage({ type: 'capture', tabId: tabs[0].id, mode: mode });
  });
}
document.getElementById('pc').addEventListener('click', function () { start('pc'); });
document.getElementById('sp').addEventListener('click', function () { start('sp'); });
