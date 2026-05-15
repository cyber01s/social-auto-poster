import express from "express";
import path from "path";
import { createServer as createViteServer } from "vite";
import Parser from "rss-parser";
import cron from "node-cron";
import { GoogleGenAI } from "@google/genai";
import { TwitterApi } from "twitter-api-v2";
import axios from "axios";

// Types
interface AppConfig {
  rssUrl: string;
  twitterAccounts: { id: string; name: string; apiKey: string }[];
  facebookPages: { id: string; name: string; token: string }[];
  checkInterval: string; // cron string
}

interface LogEntry {
  id: string;
  timestamp: string;
  platform: string;
  status: "success" | "error";
  message: string;
  postTitle?: string;
  generatedText?: string;
}

// In-Memory Database
const db = {
  config: {
    rssUrl: "https://newfortech.com/feed", // Default user feed
    twitterAccounts: [],
    facebookPages: [],
    checkInterval: "0 9 * * *", // Default: Every day at 9 AM
  } as AppConfig,
  logs: [] as LogEntry[],
  lastPostedGuid: "" as string,
  cronJob: null as cron.ScheduledTask | null,
};

const DASHBOARD_PASSWORD = "UGjhfiug6(è-JHVyt5468";

const parser = new Parser({
  customFields: {
    item: [
      ['media:content', 'mediaContent'],
      ['content:encoded', 'contentEncoded']
    ],
  }
});

function addLog(entry: Omit<LogEntry, "id" | "timestamp">) {
  db.logs.unshift({
    ...entry,
    id: Math.random().toString(36).substring(7),
    timestamp: new Date().toISOString(),
  });
  // Keep only last 100 logs
  if (db.logs.length > 100) db.logs = db.logs.slice(0, 100);
}

// Memory store for OAuth flows
const oauthMemory: Record<string, { codeVerifier?: string; platform: string; redirectUri: string }> = {};

// Posting Functions
async function postToTwitter(text: string, link: string, refreshToken: string, accountId: string) {
  const clientId = process.env.TWITTER_CLIENT_ID;
  const clientSecret = process.env.TWITTER_CLIENT_SECRET;
  if (!clientId || !clientSecret) throw new Error("Twitter API credentials missing in .env");

  // Re-instantiate client with refresh token to get a fresh access token
  const client = new TwitterApi({ clientId, clientSecret });
  const { client: refreshedClient, refreshToken: newRefreshToken } = await client.refreshOAuth2Token(refreshToken);
  
  // Update the stored refresh token persistently!
  const account = db.config.twitterAccounts.find(a => a.id === accountId);
  if (account && newRefreshToken) account.apiKey = newRefreshToken;

  const statusContent = `${text}\n\n${link}`.trim();
  await refreshedClient.v2.tweet({ text: statusContent });
  console.log(`[Twitter] Posted: ${text} - link: ${link}`);
  return true;
}

async function postToFacebook(text: string, link: string, pageToken: string, pageId: string) {
  if (!pageToken) throw new Error("Facebook Page Access Token missing");

  // Post to page
  await axios.post(`https://graph.facebook.com/v19.0/${pageId}/feed`, {
    message: text,
    link: link,
    access_token: pageToken
  });
  
  console.log(`[Facebook] Posted to page ${pageId}: ${text} - link: ${link}`);
  return true;
}

async function generateSocialText(title: string, summary: string): Promise<string> {
  const geminiApiKey = process.env.GEMINI_API_KEY;
  if (!geminiApiKey || geminiApiKey === "MY_GEMINI_API_KEY") {
    return `Check out this new post: ${title}`;
  }
  
  try {
    const ai = new GoogleGenAI({ apiKey: geminiApiKey });
    const prompt = `Write an engaging, short, human-like social media post for the following article. Include relevant emojis. Do not include URLs or hashtags unless absolutely necessary.\nTitle: ${title}\nSummary: ${summary.substring(0, 500)}`;

    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: prompt,
    });
    return response.text || title;
  } catch (err: any) {
    console.error("Gemini AI generation failed:", err.message || err);
    return `Check out this interesting read: ${title}`;
  }
}

// Core Automation Logic
async function checkFeedAndPost() {
  if (!db.config.rssUrl) {
    console.log("No RSS URL configured, skipping feed check.");
    return;
  }

  try {
    addLog({ platform: "System", status: "success", message: `Checking RSS feed: ${db.config.rssUrl}` });
    const feed = await parser.parseURL(db.config.rssUrl);

    if (feed.items && feed.items.length > 0) {
      const latestPost = feed.items[0];

      // Check if we already posted this
      if (latestPost.guid === db.lastPostedGuid || latestPost.link === db.lastPostedGuid) {
        addLog({ platform: "System", status: "success", message: "No new posts found." });
        return;
      }

      const postTitle = latestPost.title || "New post";
      const postLink = latestPost.link || "";
      const contentSummary = latestPost.contentSnippet || latestPost.contentEncoded || postTitle;
      
      const socialText = await generateSocialText(postTitle, contentSummary);
      
      // Attempt Twitter Posts
      for (const account of db.config.twitterAccounts) {
        if (!account.apiKey) continue;
        try {
          await postToTwitter(socialText, postLink, account.apiKey);
          addLog({ platform: `Twitter (${account.name})`, status: "success", message: "Successfully posted", postTitle, generatedText: socialText });
        } catch (err: any) {
          addLog({ platform: `Twitter (${account.name})`, status: "error", message: err.message, postTitle });
        }
      }

      // Attempt Facebook Posts
      for (const page of db.config.facebookPages) {
        if (!page.token) continue;
        try {
          await postToFacebook(socialText, postLink, page.token);
          addLog({ platform: `Facebook (${page.name})`, status: "success", message: "Successfully posted", postTitle, generatedText: socialText });
        } catch (err: any) {
          addLog({ platform: `Facebook (${page.name})`, status: "error", message: err.message, postTitle });
        }
      }

      // Update last posted id
      db.lastPostedGuid = latestPost.guid || latestPost.link || "";

    } else {
      addLog({ platform: "System", status: "error", message: "RSS feed is empty format." });
    }
  } catch (error: any) {
    console.error("Error fetching RSS feed:", error);
    addLog({ platform: "System", status: "error", message: `Failed to fetch RSS: ${error.message}` });
  }
}

// Start Cron schedule
function scheduleJob() {
  if (db.cronJob) {
    db.cronJob.stop();
  }
  if (!cron.validate(db.config.checkInterval)) {
    console.error("Invalid cron interval format");
    return;
  }
  
  db.cronJob = cron.schedule(db.config.checkInterval, () => {
    checkFeedAndPost();
  });
  console.log(`Cron job scheduled with interval: ${db.config.checkInterval}`);
}

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json());

  // Authentication Middleware
  const authMiddleware = (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const authHeader = req.headers.authorization;
    if (authHeader === `Bearer ${DASHBOARD_PASSWORD}`) {
      next();
    } else {
      res.status(401).json({ error: "Unauthorized" });
    }
  };

  app.post("/api/verify", (req, res) => {
    if (req.body.password === DASHBOARD_PASSWORD) {
      res.json({ success: true });
    } else {
      res.status(401).json({ success: false });
    }
  });

  // --- OAuth Flow Routes ---
  app.get("/api/auth/twitter/url", (req, res) => {
    const clientId = process.env.TWITTER_CLIENT_ID;
    const clientSecret = process.env.TWITTER_CLIENT_SECRET;
    if (!clientId || !clientSecret) return res.status(400).json({ error: "X (Twitter) Client credentials not configured in Environment Variables." });

    const redirectUri = `${process.env.APP_URL}/api/auth/twitter/callback`;
    const client = new TwitterApi({ clientId, clientSecret });
    const { url, codeVerifier, state } = client.generateOAuth2AuthLink(redirectUri, { scope: ['tweet.read', 'tweet.write', 'users.read', 'offline.access'] });
    
    oauthMemory[state] = { codeVerifier, platform: 'twitter', redirectUri };
    
    res.json({ url });
  });

  app.get("/api/auth/twitter/callback", async (req, res) => {
    const { state, code } = req.query;
    const sessionData = oauthMemory[state as string];
    if (!sessionData || sessionData.platform !== 'twitter') return res.status(400).send("Invalid state parameter");
    
    const clientId = process.env.TWITTER_CLIENT_ID;
    const clientSecret = process.env.TWITTER_CLIENT_SECRET;
    
    try {
      const client = new TwitterApi({ clientId: clientId!, clientSecret: clientSecret! });
      const { client: loggedClient, refreshToken } = await client.loginWithOAuth2({ 
        code: code as string, 
        codeVerifier: sessionData.codeVerifier as string, 
        redirectUri: sessionData.redirectUri 
      });
      
      const user = await loggedClient.v2.me();
      
      if (!db.config.twitterAccounts.find(a => a.id === user.data.id)) {
        db.config.twitterAccounts.push({
          id: user.data.id,
          name: user.data.username,
          apiKey: refreshToken!, 
        });
        scheduleJob();
      }
      
      res.send(`<html><body><script>if (window.opener) { window.opener.postMessage({ type: 'OAUTH_AUTH_SUCCESS', platform: 'twitter' }, '*'); window.close(); } else { window.location.href = '/'; }</script><p>X Account linked! You can close this window.</p></body></html>`);
    } catch (error: any) {
      console.error("Twitter OAuth callback error:", error);
      res.status(500).send(`Authentication failed: ${error.message}`);
    }
  });

  app.get("/api/auth/facebook/url", (req, res) => {
    const clientId = process.env.FACEBOOK_CLIENT_ID;
    const clientSecret = process.env.FACEBOOK_CLIENT_SECRET;
    if (!clientId || !clientSecret) return res.status(400).json({ error: "Facebook Client credentials not configured in Environment Variables." });

    const redirectUri = `${process.env.APP_URL}/api/auth/facebook/callback`;
    const state = Math.random().toString(36).substring(7);
    
    oauthMemory[state] = { platform: 'facebook', redirectUri };
    
    const url = `https://www.facebook.com/v19.0/dialog/oauth?client_id=${clientId}&redirect_uri=${redirectUri}&state=${state}&scope=pages_manage_posts,pages_show_list,pages_read_engagement,public_profile`;
    res.json({ url });
  });

  app.get("/api/auth/facebook/callback", async (req, res) => {
    const { state, code } = req.query;
    const sessionData = oauthMemory[state as string];
    if (!sessionData || sessionData.platform !== 'facebook') return res.status(400).send("Invalid state parameter");
    
    const clientId = process.env.FACEBOOK_CLIENT_ID;
    const clientSecret = process.env.FACEBOOK_CLIENT_SECRET;
    
    try {
      const tokenRes = await axios.get(`https://graph.facebook.com/v19.0/oauth/access_token?client_id=${clientId}&redirect_uri=${sessionData.redirectUri}&client_secret=${clientSecret}&code=${code}`);
      const userToken = tokenRes.data.access_token;
      
      const pagesRes = await axios.get(`https://graph.facebook.com/v19.0/me/accounts?access_token=${userToken}`);
      const pages = pagesRes.data.data;
      
      for (const page of pages) {
        if (!db.config.facebookPages.find(p => p.id === page.id)) {
          db.config.facebookPages.push({
            id: page.id,
            name: page.name,
            token: page.access_token, 
          });
        }
      }
      scheduleJob();
      
      res.send(`<html><body><script>if (window.opener) { window.opener.postMessage({ type: 'OAUTH_AUTH_SUCCESS', platform: 'facebook' }, '*'); window.close(); } else { window.location.href = '/'; }</script><p>Facebook Pages linked! You can close this window.</p></body></html>`);
    } catch (error: any) {
      console.error("Facebook OAuth callback error:", error.response?.data || error);
      res.status(500).send(`Authentication failed: ${error.message}`);
    }
  });
  // --- End OAuth Flow Routes ---

  // API Routes
  app.get("/api/config", authMiddleware, (req, res) => {
    res.json(db.config);
  });

  app.post("/api/config", authMiddleware, (req, res) => {
    const { rssUrl, twitterAccounts = [], facebookPages = [], checkInterval } = req.body;
    db.config = { ...db.config, rssUrl, twitterAccounts, facebookPages, checkInterval };
    scheduleJob();
    res.json({ success: true, config: db.config });
  });

  app.get("/api/logs", authMiddleware, (req, res) => {
    res.json({ logs: db.logs });
  });

  app.post("/api/trigger", authMiddleware, async (req, res) => {
    await checkFeedAndPost();
    res.json({ success: true, message: "Manual trigger completed", logs: db.logs.slice(0, 5) });
  });

  app.post("/api/clear-logs", authMiddleware, (req, res) => {
    db.logs = [];
    res.json({ success: true });
  });

  // Start background job initially
  scheduleJob();

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
