// グローバル変数
let currentUser = null;
let accessToken = null;

// 設定（実際の値はデプロイ時に設定）
const CONFIG = {
    GOOGLE_CLIENT_ID: '', // Google Cloud ConsoleのClient ID
    GAS_API_URL: '', // GASのWebアプリURL
};

// DOM要素
const loginContainer = document.getElementById('login-container');
const chatContainer = document.getElementById('chat-container');
const chatMessages = document.getElementById('chat-messages');
const messageInput = document.getElementById('message-input');
const sendBtn = document.getElementById('send-btn');
const googleSignInBtn = document.getElementById('google-signin-btn');
const logoutBtn = document.getElementById('logout-btn');
const userAvatar = document.getElementById('user-avatar');
const userName = document.getElementById('user-name');
const loading = document.getElementById('loading');

// 初期化
document.addEventListener('DOMContentLoaded', () => {
    initApp();
    setupEventListeners();
    registerServiceWorker();
});

// アプリ初期化
function initApp() {
    // ローカルストレージから認証情報を復元
    const savedUser = localStorage.getItem('currentUser');
    const savedToken = localStorage.getItem('accessToken');

    if (savedUser && savedToken) {
        currentUser = JSON.parse(savedUser);
        accessToken = savedToken;
        showChatInterface();
    } else {
        showLoginInterface();
    }
}

// イベントリスナー設定
function setupEventListeners() {
    // Google Sign-In
    googleSignInBtn.addEventListener('click', handleGoogleSignIn);

    // ログアウト
    logoutBtn.addEventListener('click', handleLogout);

    // メッセージ送信
    sendBtn.addEventListener('click', handleSendMessage);
    messageInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            handleSendMessage();
        }
    });

    // テキストエリアの自動リサイズ
    messageInput.addEventListener('input', () => {
        messageInput.style.height = 'auto';
        messageInput.style.height = messageInput.scrollHeight + 'px';
        sendBtn.disabled = messageInput.value.trim() === '';
    });
}

// Google Sign-In
async function handleGoogleSignIn() {
    try {
        // Google Identity Services を使用した認証
        google.accounts.oauth2.initTokenClient({
            client_id: CONFIG.GOOGLE_CLIENT_ID,
            scope: 'https://www.googleapis.com/auth/userinfo.profile https://www.googleapis.com/auth/userinfo.email',
            callback: async (response) => {
                if (response.access_token) {
                    accessToken = response.access_token;

                    // ユーザー情報を取得
                    const userInfo = await fetchUserInfo(accessToken);

                    if (userInfo) {
                        currentUser = {
                            name: userInfo.name,
                            email: userInfo.email,
                            picture: userInfo.picture,
                        };

                        // ローカルストレージに保存
                        localStorage.setItem('currentUser', JSON.stringify(currentUser));
                        localStorage.setItem('accessToken', accessToken);

                        showChatInterface();
                    }
                }
            },
        }).requestAccessToken();
    } catch (error) {
        console.error('Google Sign-In error:', error);
        alert('ログインに失敗しました。もう一度お試しください。');
    }
}

// ユーザー情報取得
async function fetchUserInfo(token) {
    try {
        const response = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
            headers: {
                Authorization: `Bearer ${token}`,
            },
        });

        if (response.ok) {
            return await response.json();
        }
    } catch (error) {
        console.error('Failed to fetch user info:', error);
    }
    return null;
}

// ログアウト
function handleLogout() {
    currentUser = null;
    accessToken = null;
    localStorage.removeItem('currentUser');
    localStorage.removeItem('accessToken');

    // チャット履歴をクリア
    chatMessages.innerHTML = `
        <div class="message bot-message">
            <div class="message-content">
                <p>こんにちは！在庫の出庫・入庫を自然な言葉で教えてください。</p>
                <p class="example">例: 「アローマファインを2個使いました」「グローブMサイズが10箱届きました」</p>
            </div>
        </div>
    `;

    showLoginInterface();
}

// ログイン画面表示
function showLoginInterface() {
    loginContainer.classList.remove('hidden');
    chatContainer.classList.add('hidden');
}

// チャット画面表示
function showChatInterface() {
    loginContainer.classList.add('hidden');
    chatContainer.classList.remove('hidden');

    // ユーザー情報を表示
    if (currentUser) {
        userAvatar.src = currentUser.picture || '/icon-192.png';
        userName.textContent = currentUser.name || currentUser.email;
    }
}

// メッセージ送信
async function handleSendMessage() {
    const text = messageInput.value.trim();

    if (!text || !accessToken) {
        return;
    }

    // ユーザーメッセージを表示
    addMessage(text, 'user');

    // 入力欄をクリア
    messageInput.value = '';
    messageInput.style.height = 'auto';
    sendBtn.disabled = true;

    // ローディング表示
    showLoading();

    try {
        // GAS APIにリクエスト送信
        const response = await fetch(CONFIG.GAS_API_URL, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${accessToken}`,
            },
            body: JSON.stringify({
                text: text,
                userEmail: currentUser.email,
            }),
        });

        if (!response.ok) {
            throw new Error(`HTTP error! status: ${response.status}`);
        }

        const data = await response.json();

        // AIの応答を表示
        if (data.status === 'success' || data.status === 'info') {
            addMessage(data.message, 'bot');
        } else if (data.status === 'error') {
            addMessage(data.message, 'bot', true);
        } else {
            addMessage(data.message || 'エラーが発生しました', 'bot', true);
        }
    } catch (error) {
        console.error('Failed to send message:', error);
        addMessage('通信エラーが発生しました。もう一度お試しください。', 'bot', true);
    } finally {
        hideLoading();
    }
}

// メッセージを追加
function addMessage(text, sender, isError = false) {
    const messageDiv = document.createElement('div');
    messageDiv.className = `message ${sender}-message ${isError ? 'error-message' : ''}`;

    const contentDiv = document.createElement('div');
    contentDiv.className = 'message-content';

    // 改行を保持してHTMLに変換
    const formattedText = text.replace(/\n/g, '<br>');
    contentDiv.innerHTML = `<p>${formattedText}</p>`;

    messageDiv.appendChild(contentDiv);
    chatMessages.appendChild(messageDiv);

    // 最下部にスクロール
    chatMessages.parentElement.scrollTop = chatMessages.parentElement.scrollHeight;
}

// ローディング表示
function showLoading() {
    loading.classList.remove('hidden');
}

// ローディング非表示
function hideLoading() {
    loading.classList.add('hidden');
}

// Service Worker登録（PWA対応）
async function registerServiceWorker() {
    if ('serviceWorker' in navigator) {
        try {
            const registration = await navigator.serviceWorker.register('/service-worker.js');
            console.log('Service Worker registered:', registration);
        } catch (error) {
            console.error('Service Worker registration failed:', error);
        }
    }
}

// Google Identity Services のコールバック（HTMLから呼ばれる）
function handleCredentialResponse(response) {
    // この関数は使用しない（代わりにinitTokenClientを使用）
    console.log('Credential response:', response);
}
