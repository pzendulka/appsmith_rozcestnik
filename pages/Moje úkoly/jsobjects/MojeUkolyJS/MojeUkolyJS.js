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
		await storeValue("ukolySession", null, false);
		await storeValue("ukolyUser", "", false);
		await storeValue("ukolyExp", 0, false);
		await storeValue("ukolyTasks", [], false);
		await storeValue("ukolyTask", null, false);
		await storeValue("ukolyOpen", null, false);
		await UkLogin.clear();
		await UkList.clear();
		await UkDetail.clear();
		await UkDone.clear();
		await UkComment.clear();
		resetWidget("InputUkAuth", false);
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

	// ------------------------------------------------------------ seznam a detail úkolu
	// Seznam i detail kreslí vlastní komponenta CstUkoly (zdroj ukoly_ui.js a ukoly_ui.css). Data si bere
	// z appsmith.store (ukolyTasks, ukolyOpen, ukolyTask, ukolySent) a akce posílá do funkcí níže.
	async openDetail(gid) {
		if (!gid) return;
		await storeValue("ukolyTask", null, false);
		await storeValue("ukolyOpen", gid, false);
		const data = await this.call(UkDetail, { task_gid: gid });
		if (appsmith.store.ukolyOpen !== gid) return;      // mezitím zavřeno nebo otevřen jiný úkol
		if (!data) {
			await storeValue("ukolyOpen", null, false);
			return;
		}
		await storeValue("ukolyTask", data.task, false);
	},

	async closeDetail() {
		await storeValue("ukolyOpen", null, false);
		await storeValue("ukolyTask", null, false);
	},

	// Odškrtnutí v seznamu i tlačítko v detailu. Detail zůstává otevřený, úkol se v seznamu přesune do „Hotovo“.
	async toggleDone(gid, completed) {
		if (!gid) return;
		const data = await this.call(UkDone, { task_gid: gid, completed: completed !== false });
		if (!data) return;
		const open = appsmith.store.ukolyTask;
		if (open && data.task && open.gid === data.task.gid) {
			await storeValue("ukolyTask", Object.assign({}, open, data.task), false);
		}
		showAlert((data.task && data.task.completed ? "Hotovo: " : "Vráceno mezi nedokončené: ") + ((data.task && data.task.name) || ""), "success");
	},

	async comment(gid, text) {
		const body = String(text || "").trim();
		if (!gid) return;
		if (!body) {
			showAlert("Napiš text komentáře.", "warning");
			return;
		}
		const data = await this.call(UkComment, { task_gid: gid, text: body });
		if (!data) return;
		if (appsmith.store.ukolyOpen === gid) await storeValue("ukolyTask", data.task, false);
		await storeValue("ukolySent", Date.now(), false);   // komponenta podle toho vyprázdní pole pro psaní
		showAlert("Komentář je přidaný.", "success");
	},
}
