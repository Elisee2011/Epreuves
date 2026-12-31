(() => {
  const SUPABASE_URL = "https://cigtsvzyeaxluneexnsa.supabase.co";
  const TURNSTILE_SITE_KEY = "0x4AAAAAAF4asAUByI_YNa1e";
  const $ = id => document.getElementById(id);
  const form = $("public-submit-form");
  if (!form) return;

  let turnstileWidget = null;
  let turnstileToken = "";
  const button = $("public-submit-button");
  const feedback = (message, success = false) => {
    const el = $("public-submit-feedback");
    el.textContent = message;
    el.classList.toggle("success", success);
  };
  const busy = (value, label) => {
    button.disabled = value || !turnstileToken;
    button.textContent = label;
  };
  function renderTurnstile() {
    if (!window.turnstile || turnstileWidget !== null) return;
    turnstileWidget = window.turnstile.render("#public-turnstile", {
      sitekey: TURNSTILE_SITE_KEY,
      theme: "auto",
      callback(token) {
        turnstileToken = token;
        button.disabled = false;
        feedback("Vérification anti-robot réussie. Tu peux envoyer ton épreuve.");
      },
      "expired-callback"() {
        turnstileToken = "";
        button.disabled = true;
        feedback("La vérification a expiré. Valide à nouveau le contrôle anti-robot.");
      },
      "error-callback"() {
        turnstileToken = "";
        button.disabled = true;
        feedback("Le contrôle anti-robot n'a pas pu se charger. Actualise la page.");
      }
    });
  }
  window.addEventListener("turnstile-ready", renderTurnstile);
  if (window.turnstile) renderTurnstile();

  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (!turnstileToken) {
      feedback("Valide le contrôle anti-robot avant l'envoi.");
      return;
    }
    const file = $("public-pdf").files[0];
    if (!file) return feedback("Sélectionne un fichier PDF.");
    if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) return feedback("Le fichier doit être au format PDF.");
    if (file.size < 1 || file.size > 15 * 1024 * 1024) return feedback("Le PDF doit peser au maximum 15 Mo.");
    const type = $("public-type").value;
    const metadata = {
      campus: $("public-campus").value,
      class_name: $("public-class").value,
      subject: $("public-subject").value.trim(),
      exam_type: type,
      term: Number($("public-term").value),
      number: type === "Composition" ? "composition" : $("public-number").value,
      school_year: $("public-year").value.trim(),
      notes: $("public-notes").value.trim() || null
    };
    if (!metadata.campus || !metadata.class_name || !metadata.subject || !/^20\d{2}-20\d{2}$/.test(metadata.school_year)) {
      return feedback("Vérifie les informations obligatoires et le format de l'année scolaire (ex. 2026-2027).");
    }

    busy(true, "Envoi en cours…");
    feedback("Envoi et vérification de ton épreuve…");
    const payload = new FormData();
    payload.append("pdf", file);
    payload.append("metadata", JSON.stringify(metadata));
    payload.append("turnstileToken", turnstileToken);
    payload.append("website", "");
    try {
      const response = await fetch(SUPABASE_URL + "/functions/v1/submit-exam", {
        method: "POST",
        body: payload,
        cache: "no-store"
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.success) throw new Error(result.error || "L'envoi a échoué. Réessaie.");
      form.reset();
      turnstileToken = "";
      if (window.turnstile && turnstileWidget !== null) window.turnstile.reset(turnstileWidget);
      button.disabled = true;
      button.textContent = "Envoyer l'épreuve";
      feedback(result.message || "Épreuve ajoutée à la bibliothèque avec succès.", true);
    } catch (error) {
      console.error("Public exam submission:", error);
      feedback(error.message || "Impossible d'envoyer l'épreuve. Réessaie.");
      turnstileToken = "";
      if (window.turnstile && turnstileWidget !== null) window.turnstile.reset(turnstileWidget);
      button.disabled = true;
      button.textContent = "Envoyer l'épreuve";
    }
  });
})();