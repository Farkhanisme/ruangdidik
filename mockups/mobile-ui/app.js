(() => {
  const phone = document.getElementById('phone');
  const themeButtons = Array.from(document.querySelectorAll('[data-theme-set]'));
  const stateSelect = document.getElementById('exam-state');
  const examContainer = document.getElementById('exam-state-container');
  const screens = Array.from(document.querySelectorAll('.screen'));

  let currentScreen = 'login';
  let examState = 'default';
  const readyOverrides = new Set();

  const icon = (name) =>
    `<svg class="icon" aria-hidden="true"><use href="#icon-${name}"></use></svg>`;

  const setTheme = (theme) => {
    phone.dataset.theme = theme;
    themeButtons.forEach((button) => {
      button.setAttribute('aria-pressed', String(button.dataset.themeSet === theme));
    });
    try {
      localStorage.setItem('ruangdidik.mockup.theme', theme);
    } catch (_) {
      // localStorage can be blocked by browser privacy settings.
    }
  };

  themeButtons.forEach((button) => {
    button.addEventListener('click', () => setTheme(button.dataset.themeSet));
  });

  try {
    const savedTheme = localStorage.getItem('ruangdidik.mockup.theme');
    if (savedTheme === 'light' || savedTheme === 'dark') setTheme(savedTheme);
  } catch (_) {
    // Keep the default light theme when storage is unavailable.
  }

  const exams = [
    {
      id: 'mtk',
      title: 'Ujian Tengah Semester',
      subject: 'Matematika Wajib',
      duration: '90 menit',
      date: 'Rabu, 16 Des 2026 · 07:30',
      ready: true,
    },
    {
      id: 'arab',
      title: 'Ujian Praktik',
      subject: 'Bahasa Arab',
      duration: '60 menit',
      date: 'Kamis, 17 Des 2026 · 09:00',
      ready: false,
    },
    {
      id: 'indo',
      title: 'Ujian Susulan',
      subject: 'Bahasa Indonesia',
      duration: '45 menit',
      date: 'Jumat, 18 Des 2026 · 10:00',
      ready: false,
    },
  ];

  const isReady = (exam) =>
    examState === 'ready' || exam.ready || readyOverrides.has(exam.id);

  const examCard = (exam) => {
    const ready = isReady(exam);
    const badge = ready
      ? `<span class="badge badge-success">${icon('cloud-check')} Siap offline</span>`
      : `<span class="badge badge-neutral">${icon('circle-dashed')} Belum diunduh</span>`;

    const actions = ready
      ? `<button class="btn btn-primary" type="button" data-action="start" data-exam-id="${exam.id}">
           ${icon('play')} Mulai
         </button>
         <button class="btn btn-outline" type="button" data-action="download" data-exam-id="${exam.id}">
           ${icon('download')} Unduh ulang
         </button>`
      : `<button class="btn btn-primary" type="button" data-action="download" data-exam-id="${exam.id}">
           ${icon('download')} Unduh paket
         </button>
         <button class="btn btn-outline" type="button" disabled>
           ${icon('play')} Mulai
         </button>`;

    return `
      <article class="exam-card">
        <div class="exam-card-header">
          <h2 class="card-title">${exam.title}</h2>
          ${badge}
        </div>
        <div class="meta-list">
          <p class="meta-item">${icon('clipboard')} ${exam.subject} · ${exam.duration}</p>
          <p class="meta-item">${icon('calendar')} ${exam.date}</p>
        </div>
        <div class="card-actions">${actions}</div>
      </article>
    `;
  };

  const skeletonCard = () => `
    <div class="skeleton-card" aria-hidden="true">
      <div class="sk sk-title"></div>
      <div class="sk sk-line"></div>
      <div class="sk sk-line-long"></div>
      <div class="sk-actions">
        <div class="sk-button"></div>
        <div class="sk-button"></div>
      </div>
    </div>
  `;

  const stateCard = ({ iconName, danger = false, title, description, actionLabel, action }) => `
    <div class="state-card">
      <span class="state-icon ${danger ? 'state-icon-danger' : ''}">
        ${icon(iconName)}
      </span>
      <h2>${title}</h2>
      <p>${description}</p>
      <button class="btn btn-primary" type="button" data-action="${action}">
        ${icon('refresh')} ${actionLabel}
      </button>
    </div>
  `;

  const renderExams = () => {
    examContainer.setAttribute('aria-busy', String(examState === 'loading'));

    if (examState === 'loading') {
      examContainer.innerHTML = `
        <p class="loading-note" role="status">
          ${icon('loader')} Memuat daftar ujian…
        </p>
        ${skeletonCard()}
        ${skeletonCard()}
        ${skeletonCard()}
      `;
      return;
    }

    if (examState === 'empty') {
      examContainer.innerHTML = stateCard({
        iconName: 'inbox',
        title: 'Belum ada ujian',
        description: 'Ujian yang dijadwalkan sekolah akan muncul di sini.',
        actionLabel: 'Muat ulang',
        action: 'retry',
      });
      return;
    }

    if (examState === 'error') {
      examContainer.innerHTML = stateCard({
        iconName: 'alert',
        danger: true,
        title: 'Gagal memuat daftar ujian',
        description: 'Periksa koneksi internet lalu coba lagi.',
        actionLabel: 'Muat ulang',
        action: 'retry',
      });
      return;
    }

    examContainer.innerHTML = exams.map(examCard).join('');
  };

  renderExams();

  stateSelect.addEventListener('change', (event) => {
    examState = event.target.value;
    renderExams();
  });

  examContainer.addEventListener('click', (event) => {
    const button = event.target.closest('[data-action]');
    if (!button) return;
    const { action, examId } = button.dataset;

    if (action === 'retry') {
      examState = 'default';
      readyOverrides.clear();
      stateSelect.value = 'default';
      renderExams();
      return;
    }

    if (action === 'download' && examId) {
      readyOverrides.add(examId);
      renderExams();
      return;
    }

    if (action === 'start' && examId) {
      showScreen('session');
    }
  });

  const showScreen = (name) => {
    currentScreen = name;
    screens.forEach((screen) => {
      const active = screen.dataset.screen === name;
      screen.classList.toggle('active', active);
      if (active) {
        const scroller = screen.querySelector('.content, .login-body');
        if (scroller) scroller.scrollTop = 0;
      }
    });
    const onExams = name === 'exams';
    stateSelect.disabled = !onExams;
    stateSelect.title = onExams
      ? 'Pilih state tampilan daftar ujian'
      : 'Buka layar Daftar ujian untuk mengubah state';
  };

  document.addEventListener('click', (event) => {
    const target = event.target.closest('[data-go]');
    if (!target) return;
    event.preventDefault();
    showScreen(target.dataset.go);
  });

  const loginForm = document.getElementById('login-form');
  const loginError = document.getElementById('login-error');
  const loginErrorText = document.getElementById('login-error-text');

  loginForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const school = document.getElementById('login-school').value.trim();
    const username = document.getElementById('login-username').value.trim();
    const password = document.getElementById('login-password').value;

    if (!school || !username || !password) {
      loginErrorText.textContent = 'Lengkapi kode sekolah, username, dan password.';
      loginError.hidden = false;
      return;
    }

    loginError.hidden = true;
    showScreen('home');
  });

  const changePasswordForm = document.getElementById('change-password-form');
  const cpError = document.getElementById('cp-error');
  const cpErrorText = document.getElementById('cp-error-text');

  changePasswordForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const current = document.getElementById('cp-current').value;
    const next = document.getElementById('cp-new').value;
    const confirm = document.getElementById('cp-confirm').value;
    let message = '';

    if (!current) message = 'Password saat ini wajib diisi.';
    else if (next.length < 12) message = 'Password baru minimal 12 karakter.';
    else if (next !== confirm) message = 'Ulangi password baru dengan tepat.';

    if (message) {
      cpErrorText.textContent = message;
      cpError.hidden = false;
      return;
    }

    cpError.hidden = true;
    showScreen('home');
  });

  let questionNumber = 12;
  const totalQuestions = 40;
  const examProgress = document.getElementById('exam-progress');
  const examProgressBar = document.getElementById('exam-progress-bar');
  const questionKicker = document.getElementById('question-kicker');
  const previousButton = document.getElementById('prev-btn');
  const nextButton = document.getElementById('next-btn');
  const flagButton = document.getElementById('flag-btn');
  const answerInputs = Array.from(document.querySelectorAll('input[name="answer"]'));

  const updateQuestion = () => {
    examProgress.textContent = `Soal ${questionNumber} dari ${totalQuestions}`;
    questionKicker.textContent = `Soal ${questionNumber}`;
    examProgressBar.style.width = `${(questionNumber / totalQuestions) * 100}%`;
    previousButton.disabled = questionNumber <= 1;
    nextButton.disabled = questionNumber >= totalQuestions;
  };

  const moveQuestion = (delta) => {
    const next = Math.min(totalQuestions, Math.max(1, questionNumber + delta));
    if (next === questionNumber) return;
    questionNumber = next;
    answerInputs.forEach((input) => {
      input.checked = false;
    });
    updateQuestion();
  };

  previousButton.addEventListener('click', () => moveQuestion(-1));
  nextButton.addEventListener('click', () => moveQuestion(1));
  flagButton.addEventListener('click', () => {
    const pressed = flagButton.getAttribute('aria-pressed') === 'true';
    flagButton.setAttribute('aria-pressed', String(!pressed));
  });

  updateQuestion();
})();
