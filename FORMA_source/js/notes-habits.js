// ============================================================================
// NOTES
// ============================================================================
function renderNotes() {
  $('#noteList').innerHTML = notes.map((n, i) => `
    <div class="card note-item" style="animation-delay:${Math.min(i * 45, 300)}ms">
      <div class="grow">
        <div class="cardtitle">${escapeHTML(n.title)}</div>
        <p class="muted" style="font-size:13px;white-space:pre-wrap;margin:8px 0 10px">${escapeHTML(n.body)}</p>
        <div class="tmeta">${escapeHTML(n.date)}</div>
      </div>
      <button type="button" class="iconbtn" data-del-note="${i}" title="Delete note" aria-label="Delete note">×</button>
    </div>`).join('') || '<div class="empty">A blank page can become anything. Add a note.</div>';

  $$('[data-del-note]').forEach(b => {
    b.onclick = () => {
      const note = notes[Number(b.dataset.delNote)];
      const card = b.closest('.note-item');
      if (!note || card.classList.contains('is-removing')) return;
      card.classList.add('is-removing');
      setTimeout(() => {
        const idx = notes.indexOf(note);
        if (idx === -1) return;
        notes.splice(idx, 1);
        save('notes', notes);
        renderNotes();
        offerUndo('Note deleted', () => {
          notes.splice(idx, 0, note);
          save('notes', notes);
          renderNotes();
        });
      }, 210);
    };
  });

  renderOverview();
}

$('#noteForm').onsubmit = e => {
  e.preventDefault();
  notes.unshift({ title: $('#noteTitle').value.trim(), body: $('#noteBody').value.trim(), date: today() });
  save('notes', notes);
  e.target.reset();
  renderNotes();
  toast('Note saved');
};

// ============================================================================
// HABITS (ANIMATED SVG CHECKMARKS & COMPLETION METER)
// ============================================================================
function renderHabits() {
  $('#habitDate').textContent = new Intl.DateTimeFormat('en-IN', {
    weekday: 'short', day: 'numeric', month: 'short'
  }).format(new Date());

  const doneCount = habits.filter((h, i) => checks[today() + '_' + i]).length;
  const pct = habits.length ? (doneCount / habits.length) * 100 : 0;
  if ($('#habitSummaryLine')) {
    $('#habitSummaryLine').textContent = habits.length
      ? `${doneCount} of ${habits.length} completed (${Math.round(pct)}%)`
      : 'Add your first habit below';
  }
  if ($('#habitPageMeterFill')) {
    $('#habitPageMeterFill').style.width = pct + '%';
  }

  $('#habitList').innerHTML = habits.map((h, i) => {
    const isDone = Boolean(checks[today() + '_' + i]);
    return `
      <label class="habit-row ${isDone ? 'is-done' : ''}" style="animation-delay:${Math.min(i * 40, 260)}ms">
        <input class="habit-checkbox-input" type="checkbox" data-habit="${i}" ${isDone ? 'checked' : ''}>
        <span class="habit-custom-box" aria-hidden="true">
          <svg viewBox="0 0 18 18"><polyline points="3.5 9.5 7.5 13.5 14.5 5"></polyline></svg>
        </span>
        <div class="grow">
          <div class="tname habit-title">${escapeHTML(h)}</div>
          <div class="tmeta">${streakText(i)}</div>
        </div>
        ${weekDots(i)}
        <button type="button" class="iconbtn" data-del-habit="${i}" title="Remove habit" aria-label="Remove habit">×</button>
      </label>`;
  }).join('') || '<div class="empty">Add a habit to get started.</div>';

  $$('[data-habit]').forEach(c => {
    c.onchange = () => {
      checks[today() + '_' + c.dataset.habit] = c.checked;
      save('checks', checks);
      renderHabits();
      if (c.checked && habits.every((_, i) => checks[today() + '_' + i])) {
        toast('All habits done today!');
      }
    };
  });

  $$('[data-del-habit]').forEach(b => {
    b.onclick = e => {
      e.preventDefault();
      e.stopPropagation();
      const idx = Number(b.dataset.delHabit);
      const list = $('#habitList');
      list.style.pointerEvents = 'none';
      b.closest('.habit-row').classList.add('is-removing');
      setTimeout(() => {
        list.style.pointerEvents = '';
        const removed = removeHabit(idx);
        renderHabits();
        offerUndo('Habit removed', () => {
          insertHabit(idx, removed);
          renderHabits();
        });
      }, 200);
    };
  });

  renderOverview();
}

$('#habitForm').onsubmit = e => {
  e.preventDefault();
  habits.push($('#habitName').value.trim());
  save('habits', habits);
  e.target.reset();
  renderHabits();
  toast('Habit added');
};
