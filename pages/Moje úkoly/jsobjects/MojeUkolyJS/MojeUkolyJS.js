export default {
	// ------------------------------------------------------------ přihlášení a odpočet
	// Vše se drží jen v paměti stránky (storeValue s persist=false), po obnovení stránky je uživatel odhlášen.
	// Odpočet ukazuje komponenta podle ukolyExp; tick() tady jen hlídá vypršení a odhlásí.
	async keep(data) {
		if (!data || !data.session) return;
		await storeValue("ukolySession", data.session, false);
		await storeValue("ukolyUser", (data.user && data.user.name) || "", false);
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
		await this.forget([UkLogin]);
	},

	// Smaže odpovědi dotazů z paměti stránky. Appsmith u dotazu clear() občas nemá (hlásí „clear is not a function“,
	// když zrovna dobíhá jiný dotaz); zamčení stránky ani přihlášení na tom nesmí spadnout.
	async forget(queries) {
		for (const query of queries) {
			try {
				await query.clear();
			} catch (e) {
				// nic: data stránky jsou v appsmith.store a ta už smazaná jsou
			}
		}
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
		}
	},

	async logout(message) {
		clearInterval("ukolyTimer");
		await storeValue("ukolySession", null, false);
		await storeValue("ukolyUser", "", false);
		await storeValue("ukolyExp", 0, false);
		await storeValue("ukolyTasks", [], false);
		await storeValue("ukolyTask", null, false);
		await storeValue("ukolyOpen", null, false);
		await storeValue("ukolyLide", null, false);
		await storeValue("ukolyLideChyba", "", false);
		await storeValue("ukolyLideCas", 0, false);
		await this.forget([UkPeople, UkAssign, UkLogin, UkList, UkDetail, UkDone, UkComment]);
		resetWidget("InputUkAuth", false);
		if (message) showAlert(message, "info");
	},

	loggedIn() {
		return !!appsmith.store.ukolySession;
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
	// Horní lištu (jméno, odpočet, Obnovit, Odhlásit), seznam i detail kreslí vlastní komponenta CstUkoly
	// (zdroj ukoly_ui.js a ukoly_ui.css). Data si bere z appsmith.store (ukolyUser, ukolyExp, ukolyTasks,
	// ukolyOpen, ukolyTask, ukolySent) a akce posílá do funkcí níže, do refresh() a do logout().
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
		await this.loadPeople(false);      // detail už je vidět; lidé pro předání úkolu a zmínky se dotáhnou hned za ním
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

	// mentions = ID lidí z Asany, které komentář zmiňuje přes @Jméno; Asana jim pošle upozornění
	async comment(gid, text, mentions) {
		const body = String(text || "").trim();
		const people = Array.isArray(mentions) ? mentions : [];
		if (!gid) return;
		if (!body) {
			showAlert("Napiš text komentáře.", "warning");
			return;
		}
		const data = await this.call(UkComment, { task_gid: gid, text: body, mentions: people });
		if (!data) return;
		if (appsmith.store.ukolyOpen === gid) await storeValue("ukolyTask", data.task, false);
		await storeValue("ukolySent", Date.now(), false);   // komponenta podle toho vyprázdní pole pro psaní
		const told = data.mentioned || [];
		if (told.length) showAlert("Komentář je přidaný. Upozornění dostane: " + told.join(", "), "success");
		else if (people.length) showAlert("Komentář je přidaný, ale zmínku se zapsat nepodařilo. Upozornění nikomu nepřijde.", "warning");
		else showAlert("Komentář je přidaný.", "success");
	},

	// ------------------------------------------------------------ lidé z Asany (předání úkolu, zmínky)
	// Seznam se načte hned s prvním otevřeným úkolem, takže ve výběru řešitele i u zavináče už je. Komponenta si o něj
	// řekne i sama (force = tlačítko „Zkusit znovu“). Drží se do odhlášení. Když se nenačte, komponenta ukáže důvod.
	async loadPeople(force) {
		const query = UkPeople;           // hned na začátku: po await už Appsmith dotazu občas funkce run() nedá
		if (appsmith.store.ukolyLide) return;
		const session = appsmith.store.ukolySession;
		if (!session) return;
		if (!force && Date.now() - (appsmith.store.ukolyLideCas || 0) < 8000) return;     // jedno načítání už běží
		await storeValue("ukolyLideCas", Date.now(), false);
		await storeValue("ukolyLideChyba", "", false);
		let problem = "Služba neposlala seznam lidí.";
		try {
			const data = await query.run({ session: session });
			await this.keep(data);
			if (data && Array.isArray(data.people)) {
				await storeValue("ukolyLide", data.people, false);
				return;
			}
		} catch (e) {
			const err = query.data || {};
			if (err.code === "session_expired") {
				await this.logout("Přihlášení vypršelo. Přihlas se znovu.");
				return;
			}
			problem = err.error || ("Seznam lidí se nepodařilo načíst" + (e && e.message ? " (" + e.message + ")." : "."));
		}
		await storeValue("ukolyLideChyba", problem, false);
	},

	// Předání úkolu jinému člověku: úkol z mých úkolů zmizí, nového řešitele upozorní Asana.
	async assign(gid, assignee) {
		if (!gid || !assignee) return;
		const data = await this.call(UkAssign, { task_gid: gid, assignee_gid: String(assignee) });
		if (!data) return;
		if (appsmith.store.ukolyOpen === gid) await this.closeDetail();
		showAlert("Úkol předán: " + (data.assignee || "") + ".", "success");
	},
}
