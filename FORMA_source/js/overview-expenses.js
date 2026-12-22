// ============================================================================
// OVERVIEW RENDERING (REACTIVE DATA-DRIVEN CARDS)
// ============================================================================
function renderOverview() {
  const musicTotal = music.length + cloudTracks.length;
  $('#overviewMusicCount').textContent = musicTotal + ' saved';
  $('#overviewMusicMeta').textContent = musicTotal
    ? `${musicTotal} favourite${musicTotal === 1 ? '' : 's'} in your library.`
    : 'Your soundtrack, on repeat.';

  $('#overviewExpenseCount').textContent = transactions.length + ' entr' + (transactions.length === 1 ? 'y' : 'ies');
  $('#overviewExpenseMeta').textContent = transactions.length
    ? 'Your money, a little more organised.'
    : 'Keep track without the stress.';

  const barEls = $$('#overviewExpenseBars i');
  if (barEls.length) {
    const expOnly = transactions.filter(t => t.type === 'expense');
    if (expOnly.length) {
      const catMap = {};
      expOnly.forEach(t => { catMap[t.category] = (catMap[t.category] || 0) + t.amount; });
      const vals = Object.values(catMap).sort((a, b) => b - a);
      const maxVal = Math.max(...vals, 1);
      const shape = [0.42, 0.68, 0.54, 0.94, 0.72, 0.86, 0.6];
      barEls.forEach((bar, i) => {
        const pct = vals.length >= barEls.length
          ? Math.max(24, Math.min(98, Math.round((vals[i] / maxVal) * 96)))
          : i < vals.length
            ? Math.max(30, Math.min(98, Math.round((vals[i] / maxVal) * 96)))
            : Math.round(shape[i] * 78);
        bar.style.setProperty('--bar-h', pct + '%');
      });
    } else {
      const defaults = [36, 60, 44, 88, 64, 96, 72];
      barEls.forEach((bar, i) => bar.style.setProperty('--bar-h', defaults[i] + '%'));
    }
  }

  $('#overviewNotesCount').textContent = notes.length + ' note' + (notes.length === 1 ? '' : 's');
  const notePreview = $('#overviewNotePreview');
  if (notePreview) {
    notePreview.textContent = notes.length && notes[0].title ? notes[0].title : 'dear future me,';
  }

  const done = habits.filter((h, i) => checks[today() + '_' + i]).length;
  $('#overviewHabitsCount').textContent = done + ' / ' + habits.length + ' done today';
  $('#habitProgressFill').style.width = (habits.length ? (done / habits.length) * 100 : 0) + '%';

  const tilesEl = $('#overviewHabitTiles');
  if (tilesEl) {
    const shown = habits.length ? habits.slice(0, 5) : ['1', '2', '3', '4'];
    tilesEl.innerHTML = shown.map((h, i) => {
      const isDone = habits.length ? Boolean(checks[today() + '_' + i]) : false;
      const title = habits.length ? escapeHTML(h) : 'Add a habit';
      return `<div class="habit-check ${isDone ? 'checked' : ''}" title="${title}">${isDone ? '✓' : '·'}</div>`;
    }).join('');
  }

  $('#overviewDate').textContent = new Intl.DateTimeFormat('en-IN', {
    weekday: 'long', day: 'numeric', month: 'short'
  }).format(new Date());
}

// ============================================================================
// EXPENSES
// ============================================================================
function renderTransactions() {
  const inc = transactions.filter(t => t.type === 'income').reduce((s, t) => s + t.amount, 0);
  const out = transactions.filter(t => t.type === 'expense').reduce((s, t) => s + t.amount, 0);
  $('#incomeTotal').textContent = money(inc);
  $('#expenseTotal').textContent = money(out);
  $('#netTotal').textContent = money(inc - out);

  const sorted = [...transactions].sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
  const icons = {
    Food: '🍜', Transport: '🚌', Shopping: '🛍️', Bills: '⌂',
    Entertainment: '♫', Education: '✎', Health: '✚'
  };
  const row = (t, idx) => `
    <div class="transaction" data-tx-id="${t.id}" style="animation-delay:${Math.min(idx * 35, 280)}ms">
      <div class="avatar">${t.type === 'income' ? '↙' : (icons[t.category] || '•')}</div>
      <div class="grow">
        <div class="tname">${escapeHTML(t.name)}</div>
        <div class="tmeta">${escapeHTML(t.category)} · ${escapeHTML(t.date)}</div>
      </div>
      <div class="amount ${t.type === 'income' ? 'positive' : 'negative'}">${t.type === 'income' ? '+' : '−'}${money(t.amount)}</div>
      <button type="button" class="iconbtn" data-delete-tx="${t.id}" title="Delete" aria-label="Delete transaction">×</button>
    </div>`;

  const q = ($('#txSearch').value || '').toLowerCase();
  const filtered = sorted.filter(t => (t.name + ' ' + t.category).toLowerCase().includes(q));
  $('#transactionList').innerHTML = filtered.map(row).join('') || '<div class="empty">Nothing here yet.</div>';

  const cats = {};
  transactions.filter(t => t.type === 'expense').forEach(t => {
    cats[t.category] = (cats[t.category] || 0) + t.amount;
  });
  const max = Math.max(1, ...Object.values(cats));
  $('#categoryBars').innerHTML = Object.entries(cats)
    .sort((a, b) => b[1] - a[1])
    .map(([c, v], idx) => `
      <div class="barrow">
        <span>${escapeHTML(c)}</span>
        <div class="bar"><span style="width:${(v / max) * 100}%;animation-delay:${idx * 60}ms"></span></div>
        <b>${money(v)}</b>
      </div>`)
    .join('') || '<div class="empty">Your category breakdown will appear here.</div>';

  $$('[data-delete-tx]').forEach(b => {
    b.onclick = () => {
      const id = Number(b.dataset.deleteTx);
      const removed = transactions.find(t => t.id === id);
      const rowEl = b.closest('.transaction');
      if (!removed || rowEl.classList.contains('is-removing')) return;
      rowEl.classList.add('is-removing');
      setTimeout(() => {
        transactions = transactions.filter(t => t.id !== id);
        save('transactions', transactions);
        renderTransactions();
        offerUndo('Transaction removed', () => {
          transactions.push(removed);
          save('transactions', transactions);
          renderTransactions();
        });
      }, 210);
    };
  });

  renderOverview();
}

$('#expenseForm').onsubmit = e => {
  e.preventDefault();
  transactions.push({
    id: Date.now(),
    name: $('#txName').value.trim(),
    amount: Number($('#txAmount').value),
    type: $('#txType').value,
    category: $('#txCategory').value,
    date: $('#txDate').value
  });
  save('transactions', transactions);
  e.target.reset();
  $('#txDate').value = today();
  renderTransactions();
  toast('Transaction added');
};
$('#txSearch').oninput = renderTransactions;