(function () {
  document.querySelectorAll('.copy-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const text = btn.closest('.install-cmd').querySelector('code').textContent;
      try {
        await navigator.clipboard.writeText(text);
        btn.classList.add('copied');
        setTimeout(() => btn.classList.remove('copied'), 2000);
      } catch (err) {
        console.error(err);
      }
    });
  });

  const form = document.getElementById('waitlist-form');
  if (form) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const data = new URLSearchParams({ email: form.email.value });

      try {
        await fetch('https://script.google.com/macros/s/AKfycbwzdc4-DCrhiD9YWH3w6IYUJSbGIiNnoot2AFNFjSynL6GKxNV1dUFAS1lSbXW4wzTY/exec', {
          method: 'POST',
          mode: 'no-cors',
          body: data
        });

        form.style.display = 'none';
        document.getElementById('waitlist-success').style.display = 'block';
      } catch (err) {
        console.error(err);
      }
    });
  }

  const tabs = document.querySelectorAll('.install-tabs [role="tab"]');
  tabs.forEach(tab => {
    tab.addEventListener('click', () => {
      tabs.forEach(t => t.setAttribute('aria-selected', String(t === tab)));
      tab.closest('.install').querySelector('code').textContent = tab.dataset.cmd;
    });
  });
})();
