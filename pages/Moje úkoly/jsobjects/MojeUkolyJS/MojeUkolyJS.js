export default {
	// ------------------------------------------------------------ přihlášení a odpočet
	// Vše se drží jen v paměti stránky (storeValue s persist=false), po obnovení stránky je uživatel odhlášen.
	async keep(data) {
		if (!data || !data.session) return;
		await storeValue("ukolySession", data.session, false);
		await storeValue("ukolyUser", (data.user && data.user.name) || "", false);
		await storeValue("ukolyNow", Date.now(), false);
		await storeValue("ukolyExp", Date.now() + (data.expires_in || 0) * 1000, false);
		if (data.tasks) await storeValue("ukolyTasks", data.tasks, false);
	},

	async login() {
		const auth = String(InputUkAuth.text || "").replace(/\s+/g, "");
		resetWidget("InputUkAuth", false);
		if (!/^([0-9]{13}|[0-9]{5})$/.test(auth)) {
			showAlert("Načti svou kartu nebo zadej PIN.", "warning");
			return;
		}
		try {
			const data = await UkLogin.run({ auth: auth });
			await this.keep(data);
			this.startTimer();
		} catch (e) {
			showAlert((UkLogin.data && UkLogin.data.error) || "Přihlášení se nepovedlo. Zkus to znovu.", "error");
		}
		// odpověď přihlášení (i s kartou/PINem v požadavku) nenechávat v paměti dotazu
		await UkLogin.clear();
	},

	startTimer() {
		clearInterval("ukolyTimer");
		setInterval(() => { MojeUkolyJS.tick(); }, 1000, "ukolyTimer");
	},

	async tick() {
		if (!appsmith.store.ukolySession) {
			clearInterval("ukolyTimer");
			return;
		}
		if (Date.now() >= (appsmith.store.ukolyExp || 0)) {
			await this.logout("Čas vypršel, stránka tě odhlásila.");
			return;
		}
		await storeValue("ukolyNow", Date.now(), false);
	},

	async logout(message) {
		clearInterval("ukolyTimer");
		closeModal(ModUkol.name);
		await storeValue("ukolySession", null, false);
		await storeValue("ukolyUser", "", false);
		await storeValue("ukolyExp", 0, false);
		await storeValue("ukolyTasks", [], false);
		await storeValue("ukolyTask", null, false);
		await UkLogin.clear();
		await UkList.clear();
		await UkDetail.clear();
		await UkDone.clear();
		await UkComment.clear();
		resetWidget("InputUkAuth", false);
		resetWidget("InputUkKomentar", false);
		resetWidget("TblUkoly", false);
		if (message) showAlert(message, "info");
	},

	loggedIn() {
		return !!appsmith.store.ukolySession;
	},

	userText() {
		return "👤 " + (appsmith.store.ukolyUser || "");
	},

	countdownText() {
		const ms = (appsmith.store.ukolyExp || 0) - (appsmith.store.ukolyNow || 0);
		const s = Math.max(0, Math.ceil(ms / 1000));
		return "⏱ Odhlášení za " + Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
	},

	countdownColor() {
		const ms = (appsmith.store.ukolyExp || 0) - (appsmith.store.ukolyNow || 0);
		return ms <= 60000 ? "#B91C1C" : "#231F20";
	},

	// ------------------------------------------------------------ volání služby
	// každé úspěšné volání vrací nový token s novou platností, takže odpočet začne znovu
	async call(query, params) {
		const session = appsmith.store.ukolySession;
		if (!session) {
			await this.logout();
			return null;
		}
		try {
			const data = await query.run(Object.assign({ session: session }, params || {}));
			await this.keep(data);
			return data;
		} catch (e) {
			const err = query.data || {};
			if (err.code === "session_expired") {
				await this.logout("Přihlášení vypršelo. Přihlas se znovu.");
				return null;
			}
			showAlert(err.error || "Služba neodpověděla. Zkus to znovu.", "error");
			return null;
		}
	},

	async refresh() {
		const data = await this.call(UkList, {});
		if (data) showAlert("Seznam je aktuální.", "success");
	},

	// ------------------------------------------------------------ seznam úkolů
	rows() {
		const today = moment().format("YYYY-MM-DD");
		return (appsmith.store.ukolyTasks || []).map((t) => ({
			gid: t.gid,
			stav: t.completed ? "✔ Hotovo" : !t.due_on ? "Bez termínu" : t.due_on < today ? "🔴 Po termínu" : t.due_on === today ? "🟠 Dnes" : "Později",
			ukol: t.name,
			termin: t.due_on ? moment(t.due_on).format("D. M. YYYY") : "",
			projekt: t.project || "",
		}));
	},

	summary() {
		const today = moment().format("YYYY-MM-DD");
		const open = (appsmith.store.ukolyTasks || []).filter((t) => !t.completed);
		if (!open.length) return "Nemáš žádný nedokončený úkol. 🎉";
		const late = open.filter((t) => t.due_on && t.due_on < today).length;
		const now = open.filter((t) => t.due_on === today).length;
		return "Nedokončené úkoly: " + open.length + "  ·  po termínu: " + late + "  ·  na dnes: " + now + "  ·  Klikni na úkol pro detail.";
	},

	// ------------------------------------------------------------ detail úkolu
	async openDetail() {
		const row = TblUkoly.selectedRow;
		if (!row || !row.gid) return;
		await storeValue("ukolyTask", null, false);
		resetWidget("InputUkKomentar", false);
		showModal(ModUkol.name);
		const data = await this.call(UkDetail, { task_gid: row.gid });
		if (!data) {
			closeModal(ModUkol.name);
			return;
		}
		await storeValue("ukolyTask", data.task, false);
	},

	closeDetail() {
		closeModal(ModUkol.name);
	},

	// po zavření okna zrušit výběr řádku, aby šel stejný úkol otevřít znovu
	detailClosed() {
		resetWidget("TblUkoly", false);
	},

	detailTitle() {
		const t = appsmith.store.ukolyTask;
		return t ? t.name : "Načítám úkol…";
	},

	detailMeta() {
		const t = appsmith.store.ukolyTask;
		if (!t) return "";
		const parts = [t.due_on ? "Termín: " + moment(t.due_on).format("D. M. YYYY") : "Bez termínu"];
		if (t.project) parts.push(t.project);
		if (t.completed) parts.push("✔ hotovo");
		return parts.join("  ·  ");
	},

	detailNotes() {
		const t = appsmith.store.ukolyTask;
		return t ? t.notes || "(bez popisu)" : "";
	},

	detailComments() {
		const t = appsmith.store.ukolyTask;
		if (!t) return "";
		const c = t.comments || [];
		if (!c.length) return "Zatím žádné komentáře.";
		return c.map((k) => (k.at ? moment(k.at).format("D. M. HH:mm") + "  " : "") + (k.author ? k.author + ": " : "") + k.text).join("\n\n");
	},

	doneLabel() {
		const t = appsmith.store.ukolyTask;
		return t && t.completed ? "↩ Vrátit mezi nedokončené" : "✔ Hotovo";
	},

	doneColor() {
		const t = appsmith.store.ukolyTask;
		return t && t.completed ? "#6B7280" : "#15803D";
	},

	async toggleDone() {
		const t = appsmith.store.ukolyTask;
		if (!t) return;
		const completed = !t.completed;
		const data = await this.call(UkDone, { task_gid: t.gid, completed: completed });
		if (!data) return;
		closeModal(ModUkol.name);
		showAlert((completed ? "Hotovo: " : "Vráceno mezi nedokončené: ") + t.name, "success");
	},

	async comment() {
		const t = appsmith.store.ukolyTask;
		if (!t) return;
		const text = String(InputUkKomentar.text || "").trim();
		if (!text) {
			showAlert("Napiš text komentáře.", "warning");
			return;
		}
		const data = await this.call(UkComment, { task_gid: t.gid, text: text });
		if (!data) return;
		await storeValue("ukolyTask", data.task, false);
		resetWidget("InputUkKomentar", false);
		showAlert("Komentář je přidaný.", "success");
	},
}
