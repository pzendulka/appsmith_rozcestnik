export default {
	// Stránka Párování Asany (Personalistika): kdo se kartou nebo PINem přihlásí na stránku Moje úkoly,
	// uvidí úkoly účtu v Asaně, který má tady přiřazený.
	// Seznam kreslí vlastní komponenta CstParovani (zdroj parovani_ui.js a parovani_ui.css). Data bere přímo
	// z dotazu PaList, který se spustí sám při otevření stránky a znovu po každém uložení.
	// Kdo smí párovat, hlídá služba (invoice_api): podle přihlášení do Appsmithu, stejně jako Správa PINů.
	admin() {
		return appsmith.user && appsmith.user.email ? appsmith.user.email : "";
	},

	async reload() {
		try {
			return await PaList.run();
		} catch (e) {
			return null;   // chybu ukáže komponenta: odpověď služby zůstane v PaList.data
		}
	},

	async refresh() {
		const data = await this.reload();
		if (data && data.employees) showAlert("Seznam je aktuální.", "success");
	},

	// záložka Projekty poboček: který projekt v Asaně patří pobočce (prázdné project_gid přiřazení zruší)
	async project(pobocka, project_gid) {
		if (!pobocka) return;
		let saved = false;
		try {
			await PaProject.run({ admin: this.admin(), pobocka: pobocka, project_gid: project_gid || "" });
			saved = true;
		} catch (e) {
			const err = PaProject.data || {};
			showAlert(err.error || "Uložení se nepodařilo. Zkus to znovu.", "error");
		}
		await this.reload();
		await storeValue("parovaniRev", Date.now(), false);
		if (saved) showAlert("Uloženo.", "success");
	},

	async pair(pairs) {
		if (!Array.isArray(pairs) || !pairs.length) return;
		let saved = 0;
		try {
			const data = await PaPair.run({ admin: this.admin(), pairs: pairs });
			saved = (data && data.saved) || 0;
		} catch (e) {
			const err = PaPair.data || {};
			showAlert(err.error || "Uložení se nepodařilo. Zkus to znovu.", "error");
		}
		await this.reload();
		// po neúspěchu se seznam nezmění; nové číslo přiměje komponentu vrátit rozbalovací pole do uloženého stavu
		await storeValue("parovaniRev", Date.now(), false);
		if (saved) showAlert(saved === 1 ? "Uloženo." : "Uloženo: " + saved + " zaměstnanců.", "success");
	},
};
