/* Авторизация, регистрация, «запомнить устройство», переключение
 * рабочих пространств и управление семейным доступом.
 *
 * Токен сессии — случайная строка. Сервер хранит только её SHA-256-хеш.
 * Если пользователь выбрал «запомнить устройство», токен лежит в
 * localStorage, иначе — в sessionStorage (исчезнет после закрытия вкладки).
 */
(function () {
    'use strict';

    const $ = id => document.getElementById(id);
    let eventsBound = false;
    let authExpiredHandled = false;

    /* ─────────────────────────── Хранилище ─────────────────────────── */

    function getStoredToken() {
        try {
            return localStorage.getItem(App.AUTH_TOKEN_KEY)
                || sessionStorage.getItem(App.AUTH_TOKEN_KEY);
        } catch (e) {
            return null;
        }
    }

    function saveStoredToken(token, remember) {
        try {
            localStorage.removeItem(App.AUTH_TOKEN_KEY);
            sessionStorage.removeItem(App.AUTH_TOKEN_KEY);
            if (remember) {
                localStorage.setItem(App.AUTH_TOKEN_KEY, token);
            } else {
                sessionStorage.setItem(App.AUTH_TOKEN_KEY, token);
            }
        } catch (e) {
            console.warn('Не удалось сохранить токен входа', e);
        }
    }

    function clearStoredToken() {
        try {
            localStorage.removeItem(App.AUTH_TOKEN_KEY);
            sessionStorage.removeItem(App.AUTH_TOKEN_KEY);
        } catch (e) {
            // ignore
        }
    }

    function getStoredWorkspaceId() {
        try {
            const value = Number(localStorage.getItem(App.AUTH_WORKSPACE_KEY));
            return Number.isInteger(value) && value > 0 ? value : null;
        } catch (e) {
            return null;
        }
    }

    function saveStoredWorkspaceId(workspaceId) {
        try {
            localStorage.setItem(App.AUTH_WORKSPACE_KEY, String(workspaceId));
        } catch (e) {
            // ignore
        }
    }

    function rememberAuthMessage(message) {
        try {
            sessionStorage.setItem(App.AUTH_MESSAGE_KEY, message);
        } catch (e) {
            // ignore
        }
    }

    function takeStoredAuthMessage() {
        try {
            const message = sessionStorage.getItem(App.AUTH_MESSAGE_KEY);
            sessionStorage.removeItem(App.AUTH_MESSAGE_KEY);
            return message || '';
        } catch (e) {
            return '';
        }
    }

    /* ─────────────────────────── Элементы и сообщения ─────────────────────────── */

    function showAuthMessage(message) {
        const el = $('authMessage');
        if (!el) return;
        el.textContent = message || '';
        el.hidden = !message;
    }

    function setFormError(el, message) {
        if (el) el.textContent = message || '';
    }

    function authErrorMessage(error, fallback) {
        if (error && typeof error.status === 'number') {
            return error.message || fallback;
        }
        if (error && error.name === 'TypeError') {
            return 'Не удалось связаться с сервером. Проверьте интернет и попробуйте снова.';
        }
        return (error && error.message) || fallback;
    }

    function setBusy(button, busy, busyText) {
        if (!button) return;
        if (busy) {
            if (!button.dataset.idleText) button.dataset.idleText = button.textContent;
            button.disabled = true;
            if (busyText) button.textContent = busyText;
        } else {
            button.disabled = false;
            if (button.dataset.idleText) {
                button.textContent = button.dataset.idleText;
                delete button.dataset.idleText;
            }
        }
    }

    function validEmail(value) {
        return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
    }

    /* ─────────────────────────── Переключение экранов ─────────────────────────── */

    function showAuthScreen() {
        const screen = $('authScreen');
        const shell = $('appShell');
        if (screen) screen.hidden = false;
        if (shell) shell.hidden = true;
        closeAuthMenu();
    }

    function showApp() {
        const screen = $('authScreen');
        const shell = $('appShell');
        if (screen) screen.hidden = true;
        if (shell) shell.hidden = false;
    }

    function setAuthChecking(show) {
        const checking = $('authChecking');
        const forms = $('authForms');
        if (checking) checking.hidden = !show;
        if (forms) forms.hidden = !!show;
    }

    function showAuthTab(tab) {
        const isLogin = tab !== 'register';
        const loginTab = $('authTabLogin');
        const registerTab = $('authTabRegister');
        const loginForm = $('loginForm');
        const registerForm = $('registerForm');

        if (loginTab) {
            loginTab.classList.toggle('active', isLogin);
            loginTab.setAttribute('aria-selected', String(isLogin));
        }
        if (registerTab) {
            registerTab.classList.toggle('active', !isLogin);
            registerTab.setAttribute('aria-selected', String(!isLogin));
        }
        if (loginForm) loginForm.hidden = !isLogin;
        if (registerForm) registerForm.hidden = isLogin;

        setFormError($('loginError'), '');
        setFormError($('registerError'), '');

        const field = isLogin ? $('loginEmail') : $('registerEmail');
        if (field) window.setTimeout(() => field.focus(), 0);
    }

    /* ─────────────────────────── Авторизация ─────────────────────────── */

    function currentWorkspace() {
        const list = App.auth.workspaces || [];
        return list.find(w => Number(w.id) === Number(App.auth.workspaceId)) || list[0] || null;
    }

    function chooseWorkspace(workspaces) {
        const stored = getStoredWorkspaceId();
        const list = Array.isArray(workspaces) ? workspaces : [];
        return list.find(w => Number(w.id) === stored) || list[0] || null;
    }

    function countCurrentRecords() {
        const s = App.state || {};
        return (s.accounts?.length || 0)
            + (s.transactions?.length || 0)
            + (s.budgets?.length || 0)
            + (s.regulars?.length || 0);
    }

    /** При первом входе администратора переносит старые общие настройки
     * (курсы и пользовательские категории) в её персональный ключ. */
    function migrateLegacyLocalSettings() {
        if (!App.auth.user || !App.auth.user.isAdmin) return;
        try {
            const oldKey = App.STORAGE_KEY;
            const newKey = App.getStorageKey();
            const legacy = localStorage.getItem(oldKey);
            if (!legacy) return;
            if (!localStorage.getItem(newKey)) {
                localStorage.setItem(newKey, legacy);
            }
            localStorage.removeItem(oldKey);
        } catch (e) {
            console.warn('Не удалось перенести старые локальные настройки', e);
        }
    }

    function completeAuth(data, remember) {
        if (!data || !data.token || !data.user) {
            throw new Error('Сервер не вернул данные входа');
        }

        const workspaces = Array.isArray(data.workspaces) ? data.workspaces : [];
        const workspace = chooseWorkspace(workspaces);
        if (!workspace) {
            throw new Error('Для аккаунта не найдено рабочее пространство');
        }

        saveStoredToken(data.token, remember);
        saveStoredWorkspaceId(workspace.id);
        window.location.reload();
    }

    async function submitLogin(event) {
        event.preventDefault();

        const email = $('loginEmail').value.trim().toLowerCase();
        const password = $('loginPassword').value;
        const errorEl = $('loginError');
        const submit = $('loginSubmit');

        if (!validEmail(email)) {
            setFormError(errorEl, 'Введите корректный email.');
            $('loginEmail').focus();
            return;
        }
        if (!password) {
            setFormError(errorEl, 'Введите пароль.');
            $('loginPassword').focus();
            return;
        }

        setFormError(errorEl, '');
        setBusy(submit, true, 'Входим…');

        try {
            const remember = !!$('loginRemember').checked;
            const data = await App.apiRequest(
                '/api/auth/login',
                'POST',
                { email, password, remember },
                { noAuth: true, noAuthRedirect: true }
            );
            completeAuth(data, remember);
        } catch (error) {
            setFormError(errorEl, authErrorMessage(error, 'Не удалось войти.'));
            setBusy(submit, false);
        }
    }

    async function submitRegister(event) {
        event.preventDefault();

        const email = $('registerEmail').value.trim().toLowerCase();
        const password = $('registerPassword').value;
        const password2 = $('registerPassword2').value;
        const errorEl = $('registerError');
        const submit = $('registerSubmit');

        if (!validEmail(email)) {
            setFormError(errorEl, 'Введите корректный email.');
            $('registerEmail').focus();
            return;
        }
        if (password.length < 8) {
            setFormError(errorEl, 'Пароль должен быть не короче 8 символов.');
            $('registerPassword').focus();
            return;
        }
        if (password !== password2) {
            setFormError(errorEl, 'Пароли не совпадают.');
            $('registerPassword2').focus();
            return;
        }

        setFormError(errorEl, '');
        setBusy(submit, true, 'Создаём аккаунт…');

        try {
            const remember = !!$('registerRemember').checked;
            const setupCode = $('registerSetupCode')
                ? $('registerSetupCode').value.trim()
                : '';
            const data = await App.apiRequest(
                '/api/auth/register',
                'POST',
                { email, password, remember, setupCode },
                { noAuth: true, noAuthRedirect: true }
            );
            completeAuth(data, remember);
        } catch (error) {
            setFormError(errorEl, authErrorMessage(error, 'Не удалось зарегистрироваться.'));
            setBusy(submit, false);
        }
    }

    async function handleLogout() {
        const button = $('logoutBtn');
        if (button) button.disabled = true;

        try {
            await App.apiRequest(
                '/api/auth/logout',
                'POST',
                {},
                { noAuthRedirect: true }
            );
        } catch (error) {
            console.warn('Не удалось завершить сессию на сервере', error);
        }

        clearStoredToken();
        rememberAuthMessage('Вы вышли из аккаунта.');
        window.location.reload();
    }

    /* ─────────────────────────── Аккаунт и пространства ─────────────────────────── */

    function closeAuthMenu() {
        const menu = $('authMenu');
        const button = $('authUserBtn');
        if (menu) menu.hidden = true;
        if (button) button.setAttribute('aria-expanded', 'false');
    }

    function openAuthMenu() {
        const menu = $('authMenu');
        const button = $('authUserBtn');
        if (!menu || !button || menu.hidden === false) return;

        if (typeof App.closeAccountMenu === 'function') App.closeAccountMenu();

        menu.hidden = false;
        button.setAttribute('aria-expanded', 'true');

        const rect = button.getBoundingClientRect();
        const right = Math.max(12, window.innerWidth - rect.right);
        menu.style.position = 'fixed';
        menu.style.left = 'auto';
        menu.style.right = `${right}px`;
        menu.style.top = '0px';

        // Измеряем высоту после того, как меню стало видимым, и ставим его
        // под кнопкой (или над ней, если снизу не хватает места).
        const menuHeight = menu.getBoundingClientRect().height;
        let top = Math.max(12, rect.bottom + 10);
        if (top + menuHeight > window.innerHeight - 12) {
            top = Math.max(12, rect.top - menuHeight - 10);
        }
        menu.style.top = `${top}px`;
    }

    function toggleAuthMenu() {
        const menu = $('authMenu');
        if (!menu) return;
        if (menu.hidden) openAuthMenu();
        else closeAuthMenu();
    }

    function buildWorkspaceOptions() {
        const select = $('workspaceSelect');
        if (!select) return;
        const current = currentWorkspace();
        select.replaceChildren();

        for (const workspace of App.auth.workspaces || []) {
            const option = document.createElement('option');
            option.value = String(workspace.id);
            option.textContent = workspace.name;
            select.appendChild(option);
        }
        if (current) select.value = String(current.id);
    }

    App.updateAuthUI = function updateAuthUI() {
        const user = App.auth.user;
        const current = currentWorkspace();
        App.auth.currentWorkspace = current;

        const notice = $('limitedPlanNotice');
        const importLabel = $('importBackupLabel');
        const planEl = $('authMenuPlan');
        const emailEl = $('authMenuEmail');
        const familyButton = $('familyAccessBtn');
        const userButton = $('authUserBtn');

        if (!user || !current) {
            if (notice) notice.hidden = true;
            if (importLabel) importLabel.hidden = false;
            return;
        }

        const used = countCurrentRecords();
        const isLimited = current.plan === 'limited';
        const limit = current.recordLimit || 50;
        current.recordCount = used;

        if (emailEl) emailEl.textContent = user.email;
        if (planEl) {
            const plan = isLimited
                ? `Демо-доступ: ${used} из ${limit} записей`
                : 'Полный доступ';
            planEl.textContent = user.isAdmin ? `${plan} · Администратор` : plan;
        }

        if (familyButton) familyButton.hidden = !user.isAdmin;
        if (notice) {
            notice.hidden = !isLimited;
            if (isLimited) {
                notice.textContent = `Демо-доступ: ${used} из ${limit} записей. ` +
                    'Полный доступ к семейному пространству выдаёт администратор.';
            }
        }
        if (importLabel) importLabel.hidden = isLimited;
        if (userButton) {
            userButton.title = `${user.email} — ${current.name}`;
        }

        buildWorkspaceOptions();
    };

    /* ─────────────────────────── Семейный доступ ─────────────────────────── */

    function clearFamilyMessages() {
        setFormError($('familyError'), '');
        const success = $('familySuccess');
        if (success) {
            success.textContent = '';
            success.hidden = true;
        }
    }

    function setFamilySuccess(message) {
        const el = $('familySuccess');
        if (!el) return;
        el.textContent = message || '';
        el.hidden = !message;
    }

    function renderFamilyMembers(members) {
        const container = $('familyMembers');
        if (!container) return;
        container.replaceChildren();

        for (const member of members) {
            const row = document.createElement('div');
            row.className = 'family-member';

            const info = document.createElement('div');
            info.className = 'family-member-info';

            const email = document.createElement('div');
            email.className = 'family-member-email';
            email.textContent = member.email;

            const role = document.createElement('div');
            role.className = 'family-member-role';
            role.textContent = member.role === 'owner'
                ? 'Владелец пространства'
                : 'Полный доступ';

            info.append(email, role);
            row.append(info);

            if (member.role !== 'owner') {
                const remove = document.createElement('button');
                remove.type = 'button';
                remove.className = 'family-remove-btn';
                remove.textContent = 'Забрать доступ';
                remove.dataset.userId = String(member.id);
                remove.dataset.email = member.email;
                row.append(remove);
            }

            container.append(row);
        }
    }

    async function loadFamilyMembers() {
        const container = $('familyMembers');
        if (!container) return;

        container.textContent = 'Загрузка участников…';
        try {
            const data = await App.apiRequest(
                `/api/workspaces/${App.auth.workspaceId}/members`
            );
            renderFamilyMembers(data.members || []);
        } catch (error) {
            container.textContent = '';
            setFormError($('familyError'), authErrorMessage(error, 'Не удалось загрузить участников.'));
        }
    }

    function openFamilyModal() {
        if (!App.auth.user || !App.auth.user.isAdmin) return;
        closeAuthMenu();
        clearFamilyMessages();
        const modal = $('familyModal');
        if (!modal) return;
        modal.classList.add('active');
        const email = $('familyEmail');
        if (email) email.focus();
        loadFamilyMembers();
    }

    function closeFamilyModal() {
        const modal = $('familyModal');
        if (modal) modal.classList.remove('active');
        clearFamilyMessages();
    }

    async function submitFamilyMember(event) {
        event.preventDefault();
        clearFamilyMessages();

        const input = $('familyEmail');
        const submit = $('familyAddBtn');
        const errorEl = $('familyError');
        const email = input ? input.value.trim().toLowerCase() : '';

        if (!validEmail(email)) {
            setFormError(errorEl, 'Введите корректный email пользователя.');
            if (input) input.focus();
            return;
        }

        setBusy(submit, true, 'Выдаём доступ…');
        try {
            await App.apiRequest(
                `/api/workspaces/${App.auth.workspaceId}/members`,
                'POST',
                { email }
            );
            if (input) input.value = '';
            setFamilySuccess(
                'Полный доступ выдан. Пользователь увидит пространство после входа заново или обновления страницы.'
            );
            await loadFamilyMembers();
        } catch (error) {
            setFormError(errorEl, authErrorMessage(error, 'Не удалось выдать доступ.'));
        } finally {
            setBusy(submit, false);
        }
    }

    async function removeFamilyMember(event) {
        const button = event.target.closest('.family-remove-btn');
        if (!button) return;

        const email = button.dataset.email || 'пользователя';
        if (!window.confirm(`Забрать полный доступ у ${email}?`)) return;

        clearFamilyMessages();
        button.disabled = true;
        try {
            await App.apiRequest(
                `/api/workspaces/${App.auth.workspaceId}/members/${button.dataset.userId}`,
                'DELETE'
            );
            setFamilySuccess('Доступ отозван.');
            await loadFamilyMembers();
        } catch (error) {
            setFormError($('familyError'), authErrorMessage(error, 'Не удалось отозвать доступ.'));
            button.disabled = false;
        }
    }

    /* ─────────────────────────── События ─────────────────────────── */

    function bindAuthEvents() {
        if (eventsBound) return;
        eventsBound = true;

        const loginTab = $('authTabLogin');
        const registerTab = $('authTabRegister');
        if (loginTab) loginTab.addEventListener('click', () => showAuthTab('login'));
        if (registerTab) registerTab.addEventListener('click', () => showAuthTab('register'));

        const loginForm = $('loginForm');
        const registerForm = $('registerForm');
        if (loginForm) loginForm.addEventListener('submit', submitLogin);
        if (registerForm) registerForm.addEventListener('submit', submitRegister);

        const userButton = $('authUserBtn');
        if (userButton) {
            userButton.addEventListener('click', event => {
                event.stopPropagation();
                toggleAuthMenu();
            });
        }

        const logoutButton = $('logoutBtn');
        if (logoutButton) logoutButton.addEventListener('click', handleLogout);

        const workspaceSelect = $('workspaceSelect');
        if (workspaceSelect) {
            workspaceSelect.addEventListener('change', () => {
                const id = Number(workspaceSelect.value);
                if (!Number.isInteger(id) || id < 1) return;
                if (getStoredWorkspaceId() !== id) {
                    saveStoredWorkspaceId(id);
                    window.location.reload();
                }
            });
        }

        const familyButton = $('familyAccessBtn');
        if (familyButton) familyButton.addEventListener('click', openFamilyModal);

        const familyClose = $('familyCloseBtn');
        if (familyClose) familyClose.addEventListener('click', closeFamilyModal);

        const familyModal = $('familyModal');
        if (familyModal) {
            familyModal.addEventListener('click', event => {
                if (event.target === familyModal) closeFamilyModal();
            });
        }

        const familyForm = $('addFamilyForm');
        if (familyForm) familyForm.addEventListener('submit', submitFamilyMember);

        const members = $('familyMembers');
        if (members) members.addEventListener('click', removeFamilyMember);

        document.addEventListener('click', event => {
            const menu = $('authMenu');
            const button = $('authUserBtn');
            if (!menu || menu.hidden) return;
            if (menu.contains(event.target) || (button && button.contains(event.target))) return;
            closeAuthMenu();
        });

        document.addEventListener('keydown', event => {
            if (event.key !== 'Escape') return;
            closeAuthMenu();
            const modal = $('familyModal');
            if (modal && modal.classList.contains('active')) closeFamilyModal();
        });
    }

    /* ─────────────────────────── Точка входа авторизации ─────────────────────────── */

    App.initAuth = async function initAuth() {
        bindAuthEvents();

        const storedMessage = takeStoredAuthMessage();
        if (storedMessage) showAuthMessage(storedMessage);

        const token = getStoredToken();
        if (!token) {
            App.auth.token = null;
            App.auth.user = null;
            App.auth.workspaces = [];
            App.auth.currentWorkspace = null;
            showAuthScreen();
            setAuthChecking(false);
            showAuthTab('login');
            return false;
        }

        App.auth.token = token;
        showAuthScreen();
        setAuthChecking(true);
        showAuthMessage('');

        try {
            const data = await App.apiRequest(
                '/api/auth/me',
                'GET',
                null,
                { noAuthRedirect: true }
            );

            App.auth.user = data.user;
            App.auth.workspaces = Array.isArray(data.workspaces) ? data.workspaces : [];

            const workspace = chooseWorkspace(App.auth.workspaces);
            if (!workspace) throw new Error('Для аккаунта не найдено рабочее пространство');

            App.auth.workspaceId = workspace.id;
            App.auth.currentWorkspace = workspace;
            saveStoredWorkspaceId(workspace.id);

            migrateLegacyLocalSettings();
            App.updateAuthUI();
            showApp();
            return true;
        } catch (error) {
            console.error('Не удалось проверить сессию', error);

            if (error && (error.status === 401 || error.status === 403)) {
                clearStoredToken();
                App.auth.token = null;
                App.auth.user = null;
                App.auth.workspaces = [];
                App.auth.currentWorkspace = null;
                showAuthMessage('Сессия истекла. Войдите снова.');
            } else {
                showAuthMessage(authErrorMessage(
                    error,
                    'Не удалось проверить сохранённый вход. Попробуйте войти снова.'
                ));
            }

            showAuthScreen();
            setAuthChecking(false);
            showAuthTab('login');
            return false;
        }
    };

    /** Вызывается слоем данных при 401 во время работы приложения. */
    App.handleAuthExpired = function handleAuthExpired() {
        if (authExpiredHandled) return;
        authExpiredHandled = true;
        clearStoredToken();
        rememberAuthMessage('Сессия истекла. Войдите снова.');
        window.location.reload();
    };
})();
