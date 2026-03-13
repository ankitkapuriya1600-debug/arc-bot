const TelegramBot = require('node-telegram-bot-api');
const { initializeApp } = require('firebase/app');
const { getAuth, signInWithEmailAndPassword } = require('firebase/auth');
const { getFirestore, doc, setDoc, getDoc } = require('firebase/firestore');
const express = require('express');

// 1. Firebase Config (Tamari Web App mujab)
const firebaseConfig = {
  apiKey: "AIzaSyCSWXFZ4H96IZ3f1EtDqLsLCrmHzCcaIIs",
  authDomain: "adx-reporting-app.firebaseapp.com",
  projectId: "adx-reporting-app",
  storageBucket: "adx-reporting-app.firebasestorage.app",
  messagingSenderId: "401610927948",
  appId: "1:401610927948:web:3e293ef73358e9acb9a9e9"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const APP_ID = 'arc-reporting-app';

// 2. Telegram Bot Token
const token = '8256896051:AAF74KJa_U5uAuLhPm_akKf5H-4hxV6HXWg';
const bot = new TelegramBot(token, {polling: true});

const sessions = {}; 

const getToday = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// Start Command
bot.onText(/\/start/, (msg) => {
    bot.sendMessage(msg.chat.id, "Welcome to ARC Reporting Bot! 📊\n\nPlease login to your workspace using this format:\n\n`/login your@email.com yourpassword`", {parse_mode: 'Markdown'});
});

// Login Command
bot.onText(/\/login (.+) (.+)/, async (msg, match) => {
    const chatId = msg.chat.id;
    const email = match[1];
    const password = match[2];

    bot.sendMessage(chatId, "⏳ Logging in...");
    try {
        const userCredential = await signInWithEmailAndPassword(auth, email, password);
        sessions[chatId] = { uid: userCredential.user.uid, step: 'IDLE', data: {}, config: null };
        bot.sendMessage(chatId, "✅ *Login Successful!*\n\nYour Telegram is now connected to your Workspace.\n\nSend /add to create a new entry.", {parse_mode: 'Markdown'});
    } catch (error) {
        bot.sendMessage(chatId, "❌ Login Failed. Please check your email and password.");
    }
});

// Add Entry Command
bot.onText(/\/add/, async (msg) => {
    const chatId = msg.chat.id;
    if (!sessions[chatId] || !sessions[chatId].uid) {
        return bot.sendMessage(chatId, "⚠️ Please /login first.");
    }

    bot.sendMessage(chatId, "⏳ Fetching your websites...");

    try {
        const userConfigRef = doc(db, 'artifacts', APP_ID, 'users', sessions[chatId].uid, 'settings', 'config');
        const docSnap = await getDoc(userConfigRef);
        
        let sites = [];
        let platforms = [];

        if (docSnap.exists()) {
            const data = docSnap.data();
            if (data.sitesConfig) sites = Object.keys(data.sitesConfig);
            if (data.platforms) platforms = data.platforms;
        }

        if (sites.length === 0) {
            return bot.sendMessage(chatId, "⚠️ You have no websites added. Please add them in the Web App Settings first.");
        }

        sessions[chatId].config = { sites, platforms };
        sessions[chatId].data = { date: getToday() };
        sessions[chatId].step = 'SELECT_SITE';

        // Create buttons for websites
        const keyboard = sites.map(site => ([{ text: site, callback_data: `site_${site}` }]));
        
        bot.sendMessage(chatId, `📅 Date is set to *Today* (${getToday()}).\n\n🌐 *Select a Website:*`, {
            parse_mode: 'Markdown',
            reply_markup: { inline_keyboard: keyboard }
        });

    } catch (err) {
        bot.sendMessage(chatId, "❌ Error fetching setup: " + err.message);
    }
});

// Handle Button Clicks
bot.on('callback_query', (query) => {
    const chatId = query.message.chat.id;
    const data = query.data;

    if (!sessions[chatId]) return;

    if (sessions[chatId].step === 'SELECT_SITE' && data.startsWith('site_')) {
        sessions[chatId].data.site = data.replace('site_', '');
        sessions[chatId].step = 'ASK_YESTERDAY';
        bot.sendMessage(chatId, `✅ Selected: *${sessions[chatId].data.site}*\n\n👻 Enter *Yesterday SC*:`, {parse_mode: 'Markdown'});
    }
});

// Handle Number Inputs step-by-step
bot.on('message', async (msg) => {
    const chatId = msg.chat.id;
    const text = msg.text;

    if (!text || text.startsWith('/')) return;
    if (!sessions[chatId]) return;

    const s = sessions[chatId];
    const val = parseFloat(text) || 0;

    switch (s.step) {
        case 'ASK_YESTERDAY':
            s.data.yesterday = val;
            s.step = 'ASK_MINUS';
            bot.sendMessage(chatId, "➖ Enter *Minus SC*:", {parse_mode: 'Markdown'});
            break;
        case 'ASK_MINUS':
            s.data.minus = val;
            s.step = 'ASK_PLUS';
            bot.sendMessage(chatId, "➕ Enter *Plus SC*:", {parse_mode: 'Markdown'});
            break;
        case 'ASK_PLUS':
            s.data.plus = val;
            s.step = 'ASK_ADX';
            bot.sendMessage(chatId, "💰 Enter *AdX Revenue (₹)*:", {parse_mode: 'Markdown'});
            break;
        case 'ASK_ADX':
            s.data.adx = val;
            s.step = 'ASK_ADSENSE';
            bot.sendMessage(chatId, "💵 Enter *Adsense Revenue ($)*:", {parse_mode: 'Markdown'});
            break;
        case 'ASK_ADSENSE':
            s.data.adsense = val;
            
            if(s.config.platforms && s.config.platforms.length > 0) {
                s.data.platformIndex = 0;
                s.step = 'ASK_PLATFORM';
                bot.sendMessage(chatId, `📈 Enter spend for *${s.config.platforms[0].name}*:`, {parse_mode: 'Markdown'});
            } else {
                saveData(chatId, s);
            }
            break;
            
        case 'ASK_PLATFORM':
            const pIndex = s.data.platformIndex;
            const currentPlatform = s.config.platforms[pIndex];
            s.data[currentPlatform.id] = val;
            
            if (pIndex + 1 < s.config.platforms.length) {
                s.data.platformIndex++;
                bot.sendMessage(chatId, `📈 Enter spend for *${s.config.platforms[s.data.platformIndex].name}*:`, {parse_mode: 'Markdown'});
            } else {
                saveData(chatId, s);
            }
            break;
    }
});

// Function to finally save data
async function saveData(chatId, s) {
    s.step = 'SAVING';
    bot.sendMessage(chatId, "⏳ Saving entry to Cloud...");
    
    try {
        const recId = Date.now().toString();
        const finalData = {
            id: recId,
            date: s.data.date,
            site: s.data.site,
            yesterday: s.data.yesterday,
            minus: s.data.minus,
            plus: s.data.plus,
            adx: s.data.adx,
            adsense: s.data.adsense
        };
        
        if (s.config.platforms) {
            s.config.platforms.forEach(p => {
                finalData[p.id] = s.data[p.id] || 0;
            });
        }

        const recordRef = doc(db, 'artifacts', APP_ID, 'users', s.uid, 'records', recId);
        await setDoc(recordRef, finalData);
        
        s.step = 'IDLE';
        bot.sendMessage(chatId, "✅ *Entry Saved Successfully!*\nData is now live on your Web Dashboard.\n\nSend /add to create another.", {parse_mode: 'Markdown'});
    } catch (err) {
        s.step = 'IDLE';
        bot.sendMessage(chatId, "❌ Failed to save: " + err.message);
    }
}

// Keep Render server alive
const webApp = express();
webApp.get('/', (req, res) => res.send('ARC Telegram Bot is Running Active! 🚀'));
webApp.listen(process.env.PORT || 3000, () => console.log('Bot Server Started!'));
