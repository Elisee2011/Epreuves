import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...cors, "Content-Type": "application/json" }
    });
  if (req.method !== "POST") return json({ error: "Méthode non autorisée." }, 405);

  try {
    const url = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const secret = Deno.env.get("TURNSTILE_SECRET_KEY");
    if (!url || !serviceKey || !secret) return json({ error: "Configuration serveur incomplète." }, 500);

    const form = await req.formData();
    if (String(form.get("website") || "").trim()) return json({ error: "Envoi refusé." }, 400);
    const token = String(form.get("turnstileToken") || "");
    if (!token) return json({ error: "Contrôle anti-robot manquant." }, 400);

    const ip = req.headers.get("cf-connecting-ip") ||
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "";
    const verification = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ secret, response: token, ...(ip ? { remoteip: ip } : {}) })
    });
    if (!verification.ok) return json({ error: "Le contrôle anti-robot est indisponible. Réessaie." }, 502);
    const verdict = await verification.json();
    if (!verdict.success) return json({ error: "Vérification anti-robot refusée. Réessaie." }, 403);

    const file = form.get("pdf");
    if (!(file instanceof File) || file.type !== "application/pdf" || file.size < 1 || file.size > 15 * 1024 * 1024) {
      return json({ error: "Le fichier doit être un PDF de 15 Mo maximum." }, 400);
    }

    let metadata: Record<string, unknown>;
    try {
      metadata = JSON.parse(String(form.get("metadata") || "{}"));
    } catch {
      return json({ error: "Informations invalides." }, 400);
    }

    const campuses = ["Lomé", "Atakpamé", "Kara", "Sokodé", "Dapaong", "Tsévié", "Kpalimé"];
    const classes = ["Seconde", "Première", "Terminale"];
    const types = ["Devoir", "Composition"];
    const numbers = ["1", "2", "composition", "other"];
    const campus = String(metadata.campus || "");
    const className = String(metadata.class_name || "");
    const subject = String(metadata.subject || "").trim().slice(0, 80);
    const examType = String(metadata.exam_type || "");
    const term = Number(metadata.term);
    const year = String(metadata.school_year || "");
    const number = String(metadata.number || "other");
    const notes = String(metadata.notes || "").trim().slice(0, 500) || null;

    if (!campuses.includes(campus) || !classes.includes(className) || !subject ||
        !types.includes(examType) || ![1, 2, 3].includes(term) ||
        !/^20\d{2}-20\d{2}$/.test(year) || !numbers.includes(number)) {
      return json({ error: "Certaines informations sont invalides." }, 400);
    }

    const admin = createClient(url, serviceKey);
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(ip || "unknown"));
    const ipHash = Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, "0")).join("");
    const { data: allowed, error: limitError } = await admin.rpc("check_exam_submission_limit", { p_ip_hash: ipHash });
    if (limitError) throw limitError;
    if (!allowed) return json({ error: "Maximum 4 dépôts en 10 minutes. Réessaie plus tard." }, 429);

    const id = crypto.randomUUID();
    const safeName = file.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-zA-Z0-9._-]/g, "-") || "epreuve.pdf";
    const path = "files/" + id + "/" + safeName;
    const { error: uploadError } = await admin.storage.from("exam-pdfs").upload(path, file, {
      contentType: "application/pdf", upsert: false
    });
    if (uploadError) throw uploadError;

    // Mode de contribution temporaire : Turnstile validé => publication immédiate.
    // La modération manuelle pourra être réactivée ensuite en remplaçant "approved" par "pending".
    const row = {
      campus, level: "Secondaire", class_name: className, series: null,
      subject, exam_type: examType, term,
      number: examType === "Composition" ? "composition" : number,
      school_year: year, notes, file_path: path, status: "approved"
    };
    const { data, error: insertError } = await admin.from("exams").insert(row).select("id").single();
    if (insertError) {
      await admin.storage.from("exam-pdfs").remove([path]);
      throw insertError;
    }

    return json({
      success: true,
      id: data.id,
      status: "approved",
      message: "Merci ! Ton épreuve a été ajoutée et publiée dans la bibliothèque."
    });
  } catch (error) {
    console.error("submit-exam:", error);
    return json({ error: "Erreur serveur pendant le dépôt. Réessaie plus tard." }, 500);
  }
});
