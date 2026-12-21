export default {
	// Stránka Úkoly poboček (rozcestník): náhled úkolů všech poboček pro vedení, jen ke čtení.
	// Přístup hlídá služba podle e-mailu přihlášení do Appsmithu: role ADMIN nebo MANAGER v tabulce přístupů
	// aplikace Provize (appsmith.commission_app_access). Nic se tu neodškrtává ani nekomentuje.
	// Všechno kreslí vlastní komponenta CstVedeni (stejný zdroj jako stránka Úkoly pobočky, model.readonly).
	// Zařízení si pamatuje jen naposledy vybranou pobočku (appsmith.store.vdPobocka); ostatní je v paměti stránky.

	admin() {
		return (appsmith.user && appsmith.user.email) || "";
	},

	current() {
		const data = appsmith.store.vdData;
		return (data && data.pobocka) || appsmith.store.vdPobocka || "";
	},

	// Komponenta zavolá init() hned po načtení stránky.
	async init() {
		await storeValue("vdOpen", null, false);
		await storeValue("vdTask", null, false);
		await this.load(appsmith.store.vdPobocka || "", false, false);
	},

	// quiet = obnovení, které si stránka pouští sama každou minutu: chyba nic nepřepíše a nic se nehlásí.
	async load(pobocka, fresh, quiet) {
		let data = null;
		try {
			data = await VdList.run({ admin: this.admin(), pobocka: pobocka || "", fresh: !!fresh });
		} catch (e) {
			if (quiet) return null;
			const message = (VdList.data && VdList.data.error) || "Služba neodpověděla. Zkus to znovu.";
			const old = appsmith.store.vdData;
			if (old && old.view) {
				showAlert(message, "error");      // starý seznam zůstane na obrazovce
			} else {
				await storeValue("vdError", message, false);
			}
			return null;
		}
		await storeValue("vdData", data, false);
		await storeValue("vdError", data.view_error || "", false);
		return data;
	},

	async refresh(quiet) {
		const data = await this.load(this.current(), !quiet, !!quiet);
		if (data && data.view && !quiet) showAlert("Seznam je aktuální.", "success");
	},

	async setBranch(pobocka) {
		await storeValue("vdPobocka", String(pobocka || ""), true);
		await this.closeDetail();
		await this.load(pobocka || "", false, false);
	},

	async openDetail(gid) {
		if (!gid) return;
		await storeValue("vdTask", null, false);
		await storeValue("vdOpen", gid, false);
		let data = null;
		try {
			data = await VdDetail.run({ admin: this.admin(), pobocka: this.current(), task_gid: gid });
		} catch (e) {
			showAlert((VdDetail.data && VdDetail.data.error) || "Detail se nepodařilo načíst. Zkus to znovu.", "error");
		}
		if (appsmith.store.vdOpen !== gid) return;      // mezitím zavřeno nebo otevřen jiný úkol
		if (!data || !data.task) {
			await storeValue("vdOpen", null, false);
			return;
		}
		await storeValue("vdTask", data.task, false);
	},

	async closeDetail() {
		await storeValue("vdOpen", null, false);
		await storeValue("vdTask", null, false);
	},
}
