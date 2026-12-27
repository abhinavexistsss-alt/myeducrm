/* Runs before the first paint, so a chosen theme never flashes the other one. Without a choice, the computer's own setting is used. */
try { var t = localStorage.getItem('educrm-theme'); if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t } catch (e) { /* Storage is closed in this browser. */ }
