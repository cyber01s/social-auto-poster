import React, { useState, useEffect, useCallback } from "react";
import { Share2, Rss, Clock, Save, History, Play, AlertCircle, CheckCircle2, RefreshCw, Plus, Trash2, Lock, LogOut } from "lucide-react";

interface TwitterAccount {
  id: string;
  name: string;
  apiKey: string;
}

interface FacebookPage {
  id: string;
  name: string;
  token: string;
}

interface AppConfig {
  rssUrl: string;
  twitterAccounts: TwitterAccount[];
  facebookPages: FacebookPage[];
  checkInterval: string;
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

export default function App() {
  const [config, setConfig] = useState<AppConfig>({
    rssUrl: "https://newfortech.com/feed",
    twitterAccounts: [],
    facebookPages: [],
    checkInterval: "0 9 * * *",
  });
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [loadingConfig, setLoadingConfig] = useState(true);
  const [savingConfig, setSavingConfig] = useState(false);
  const [runningTrigger, setRunningTrigger] = useState(false);

  // Authentication State
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [password, setPassword] = useState("");
  const [loginError, setLoginError] = useState("");
  const [authToken, setAuthToken] = useState<string | null>(localStorage.getItem("dashboard_auth"));

  const fetchConfig = useCallback(async (token: string) => {
    try {
      const res = await fetch("/api/config", {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!res.ok) throw new Error("Unauthorized");
      const contentType = res.headers.get("content-type");
      if (contentType && contentType.includes("application/json")) {
        const data = await res.json();
        setConfig(prev => ({
          ...prev,
          ...data,
          twitterAccounts: data.twitterAccounts || [],
          facebookPages: data.facebookPages || []
        }));
      }
    } catch (err) {
      console.error("Failed to load config:", err);
      if (err instanceof Error && err.message === "Unauthorized") {
        handleLogout();
      }
    } finally {
      setLoadingConfig(false);
    }
  }, []);

  const fetchLogs = useCallback(async (token: string) => {
    try {
      const res = await fetch("/api/logs", {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        const contentType = res.headers.get("content-type");
        if (contentType && contentType.includes("application/json")) {
          const data = await res.json();
          setLogs(data.logs || []);
        }
      }
    } catch (err) {
      console.error("Failed to load logs:", err);
    }
  }, []);

  const verifyToken = useCallback(async (token: string) => {
    try {
      const res = await fetch("/api/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: token }),
      });
      const contentType = res.headers.get("content-type");
      if (contentType && contentType.includes("application/json")) {
        const data = await res.json();
        if (data.success) {
          setIsAuthenticated(true);
          fetchConfig(token);
          fetchLogs(token);
        } else {
          handleLogout();
        }
      } else {
        throw new Error("Invalid API response format");
      }
    } catch (err) {
      handleLogout();
    }
  }, [fetchConfig, fetchLogs]);

  useEffect(() => {
    if (authToken) {
      verifyToken(authToken);
    }
  }, [authToken, verifyToken]);

  useEffect(() => {
    if (!isAuthenticated || !authToken) return;
    
    // Poll logs every 5 seconds only when authenticated
    const interval = setInterval(() => fetchLogs(authToken), 5000);
    return () => clearInterval(interval);
  }, [isAuthenticated, authToken, fetchLogs]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError("");
    try {
      const res = await fetch("/api/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const data = await res.json();
      if (data.success) {
        localStorage.setItem("dashboard_auth", password);
        setAuthToken(password);
        setIsAuthenticated(true);
        fetchConfig(password);
        fetchLogs(password);
      } else {
        setLoginError("Invalid password");
      }
    } catch (err) {
      setLoginError("Login failed. Check connection.");
    }
  };

  const handleLogout = () => {
    localStorage.removeItem("dashboard_auth");
    setAuthToken(null);
    setIsAuthenticated(false);
    setPassword("");
  };

  const handleConfigChange = (field: keyof AppConfig, value: any) => {
    setConfig((prev) => ({ ...prev, [field]: value }));
  };

  // Listen for OAuth messages
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const origin = event.origin;
      if (!origin.endsWith('.run.app') && !origin.includes('localhost')) {
        return;
      }
      if (event.data?.type === 'OAUTH_AUTH_SUCCESS' && authToken) {
        fetchConfig(authToken);
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [authToken, fetchConfig]);

  const handleOAuthConnect = async (platform: 'twitter' | 'facebook') => {
    try {
      const res = await fetch(`/api/auth/${platform}/url`);
      const data = await res.json();
      if (!res.ok) {
        alert(data.error || "Failed to get auth URL");
        return;
      }
      
      const authWindow = window.open(
        data.url,
        'oauth_popup',
        'width=600,height=700'
      );

      if (!authWindow) {
        alert('Please allow popups for this site to connect your account.');
      }
    } catch (error) {
      console.error('OAuth error:', error);
      alert('Failed to initiate connection. Check console for details.');
    }
  };

  const removeTwitterAccount = (id: string) => {
    setConfig((prev) => ({
      ...prev,
      twitterAccounts: prev.twitterAccounts.filter((acc) => acc.id !== id),
    }));
  };

  const removeFacebookPage = (id: string) => {
    setConfig((prev) => ({
      ...prev,
      facebookPages: prev.facebookPages.filter((page) => page.id !== id),
    }));
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken) return;
    setSavingConfig(true);
    try {
      const res = await fetch("/api/config", {
        method: "POST",
        headers: { 
          "Content-Type": "application/json",
          Authorization: `Bearer ${authToken}`
        },
        body: JSON.stringify(config),
      });
      if (!res.ok) throw new Error("Failed to save configuration");
    } catch (err) {
      alert("Failed to save changes.");
    } finally {
      setSavingConfig(false);
    }
  };

  const handleManualTrigger = async () => {
    if (!authToken) return;
    setRunningTrigger(true);
    try {
      await fetch("/api/trigger", { 
        method: "POST",
        headers: { Authorization: `Bearer ${authToken}` }
      });
      await fetchLogs(authToken); // Refresh immediately after manual triggering finishes
    } catch (err) {
      alert("Error triggering synchronization");
    } finally {
      setRunningTrigger(false);
    }
  };

  const handleClearLogs = async () => {
    if (!authToken) return;
    try {
      await fetch("/api/clear-logs", { 
        method: "POST",
        headers: { Authorization: `Bearer ${authToken}` }
      });
      setLogs([]);
    } catch (err) {
      alert("Failed to clear logs");
    }
  }

  if (!isAuthenticated) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4 font-sans">
        <div className="bg-white p-8 rounded-2xl shadow-xl w-full max-w-md border border-gray-100">
          <div className="flex flex-col items-center mb-8">
            <div className="bg-indigo-600 p-3 rounded-xl mb-4 shadow-sm">
              <Share2 className="text-white w-8 h-8" />
            </div>
            <h1 className="text-2xl font-bold text-gray-900">Dashboard Login</h1>
            <p className="text-gray-500 mt-2 text-sm text-center">
              Please enter the master password to configure your social auto-poster.
            </p>
          </div>
          
          <form onSubmit={handleLogin} className="space-y-6">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Password
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                  <Lock className="h-5 w-5 text-gray-400" />
                </div>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="block w-full pl-10 rounded-lg border border-gray-300 px-4 py-3 shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500 sm:text-sm transition-all"
                  placeholder="Enter your dashboard password"
                  required
                />
              </div>
              {loginError && <p className="mt-2 text-sm text-red-600 font-medium">{loginError}</p>}
            </div>
            
            <button
              type="submit"
              className="w-full flex justify-center py-3 px-4 border border-transparent rounded-lg shadow-sm text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-indigo-500 transition-colors"
            >
              Unlock Dashboard
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 text-gray-900 font-sans">
      {/* Header */}
      <header className="bg-white border-b border-gray-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex justify-between items-center h-16">
            <div className="flex items-center space-x-3">
              <div className="bg-indigo-600 p-2 rounded-lg">
                <Share2 className="text-white w-5 h-5" />
              </div>
              <h1 className="text-xl font-semibold tracking-tight">Social Auto-Poster</h1>
            </div>
            <div className="flex items-center space-x-4">
              <button
                onClick={handleManualTrigger}
                disabled={runningTrigger}
                className="inline-flex items-center px-4 py-2 bg-indigo-50 border border-transparent rounded-lg shadow-sm text-sm font-medium text-indigo-700 hover:bg-indigo-100 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                {runningTrigger ? (
                  <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
                ) : (
                  <Play className="w-4 h-4 mr-2" />
                )}
                {runningTrigger ? "Syncing..." : "Sync Now"}
              </button>
              <button
                onClick={handleLogout}
                className="inline-flex items-center px-3 py-2 text-sm font-medium text-gray-500 hover:text-gray-700 transition-colors"
                title="Logout"
              >
                <LogOut className="w-5 h-5" />
              </button>
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          
          {/* Left Column: Configuration */}
          <div className="lg:col-span-2 space-y-6">
            <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
              <div className="px-6 py-5 border-b border-gray-200">
                <h2 className="text-lg font-medium leading-none flex items-center">
                  <Rss className="w-5 h-5 mr-2 text-gray-400" />
                  Source Configuration
                </h2>
                <p className="mt-1 text-sm text-gray-500">
                  Connect your website's RSS feed to monitor for new blog posts.
                </p>
              </div>
              <div className="p-6">
                {loadingConfig ? (
                  <div className="animate-pulse flex space-x-4">
                    <div className="flex-1 space-y-4 py-1">
                      <div className="h-4 bg-gray-200 rounded w-3/4"></div>
                      <div className="space-y-2">
                        <div className="h-4 bg-gray-200 rounded"></div>
                        <div className="h-4 bg-gray-200 rounded w-5/6"></div>
                      </div>
                    </div>
                  </div>
                ) : (
                  <form onSubmit={handleSaveConfig} className="space-y-6">
                    <div>
                      <label htmlFor="rssUrl" className="block text-sm font-medium text-gray-700">
                        Website RSS / Atom Feed URL
                      </label>
                      <input
                        type="url"
                        id="rssUrl"
                        value={config.rssUrl}
                        onChange={(e) => handleConfigChange("rssUrl", e.target.value)}
                        placeholder="https://yourwebsite.com/feed.xml"
                        className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 sm:text-sm"
                        required
                      />
                    </div>

                    <div className="flex gap-4">
                      <div className="flex-1">
                        <label htmlFor="checkInterval" className="block text-sm font-medium text-gray-700">
                          Check Schedule (Cron format)
                        </label>
                        <div className="mt-1 flex rounded-md shadow-sm">
                          <span className="inline-flex items-center rounded-l-md border border-r-0 border-gray-300 bg-gray-50 px-3 text-gray-500 sm:text-sm">
                            <Clock className="w-4 h-4" />
                          </span>
                          <input
                            type="text"
                            id="checkInterval"
                            value={config.checkInterval}
                            onChange={(e) => handleConfigChange("checkInterval", e.target.value)}
                            className="block w-full min-w-0 flex-1 rounded-none rounded-r-md border border-gray-300 px-3 py-2 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 sm:text-sm"
                            placeholder="0 9 * * *"
                          />
                        </div>
                        <p className="mt-1 text-xs text-gray-500">Default: "0 9 * * *" (Every day at 9:00 AM)</p>
                      </div>
                    </div>

                    <hr className="border-gray-200 my-6" />

                    <div>
                      <div className="flex justify-between items-center mb-4">
                        <h3 className="text-md font-medium text-gray-900">API Integrations</h3>
                      </div>
                      <p className="text-sm text-gray-500 mb-6 bg-blue-50 border border-blue-100 p-3 rounded-lg">
                        <strong>Note to Admin:</strong> To enable OAuth login, you must configure your Developer App credentials (App ID and App Secret). 
                        In AI Studio, use the <strong>Secrets</strong> menu to set <code>FACEBOOK_CLIENT_ID</code>, <code>FACEBOOK_CLIENT_SECRET</code>, 
                        <code>TWITTER_CLIENT_ID</code>, and <code>TWITTER_CLIENT_SECRET</code>. On Vercel, add these to your Environment Variables.
                      </p>
                      
                      <div className="space-y-6">
                        {/* Twitter Accounts */}
                        <div>
                          <div className="flex justify-between items-center mb-3">
                            <label className="block text-sm font-medium text-gray-700">
                              X (Twitter) Accounts
                            </label>
                            <button
                              type="button"
                              onClick={() => handleOAuthConnect('twitter')}
                              className="inline-flex items-center px-3 py-1.5 border border-transparent text-xs font-medium rounded-md text-white bg-indigo-600 hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-indigo-500"
                            >
                              <Plus className="w-3 h-3 mr-1" /> Connect X Account
                            </button>
                          </div>
                          {config.twitterAccounts.length === 0 ? (
                            <p className="text-sm text-gray-500 italic">No Twitter accounts connected.</p>
                          ) : (
                            <div className="space-y-3">
                              {config.twitterAccounts.map((account) => (
                                <div key={account.id} className="flex gap-4 items-center bg-gray-50 p-3 rounded-lg border border-gray-200">
                                  <div className="flex-1">
                                    <div className="font-medium text-gray-900">@{account.name}</div>
                                    <div className="text-xs text-green-600 mt-1 flex items-center">
                                      <CheckCircle2 className="w-3 h-3 mr-1" /> Linked successfully
                                    </div>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => removeTwitterAccount(account.id)}
                                    className="p-1.5 text-red-500 hover:bg-red-50 rounded"
                                    title="Remove Account"
                                  >
                                    <Trash2 className="w-5 h-5" />
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        {/* Facebook Pages */}
                        <div>
                          <div className="flex justify-between items-center mb-3">
                            <label className="block text-sm font-medium text-gray-700">
                              Facebook Pages
                            </label>
                            <button
                              type="button"
                              onClick={() => handleOAuthConnect('facebook')}
                              className="inline-flex items-center px-3 py-1.5 border border-transparent text-xs font-medium rounded-md text-white bg-indigo-600 hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-indigo-500"
                            >
                              <Plus className="w-3 h-3 mr-1" /> Connect Facebook
                            </button>
                          </div>
                          {config.facebookPages.length === 0 ? (
                            <p className="text-sm text-gray-500 italic">No Facebook pages connected.</p>
                          ) : (
                            <div className="space-y-3">
                              {config.facebookPages.map((page) => (
                                <div key={page.id} className="flex gap-4 items-center bg-gray-50 p-3 rounded-lg border border-gray-200">
                                  <div className="flex-1">
                                    <div className="font-medium text-gray-900">{page.name}</div>
                                    <div className="text-xs text-green-600 mt-1 flex items-center">
                                      <CheckCircle2 className="w-3 h-3 mr-1" /> Ready to post
                                    </div>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => removeFacebookPage(page.id)}
                                    className="p-1.5 text-red-500 hover:bg-red-50 rounded"
                                    title="Remove Page"
                                  >
                                    <Trash2 className="w-5 h-5" />
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="pt-4 border-t border-gray-200 flex justify-end">
                      <button
                        type="submit"
                        disabled={savingConfig}
                        className="inline-flex items-center px-4 py-2 bg-indigo-600 border border-transparent rounded-lg shadow-sm text-sm font-medium text-white hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-indigo-500 disabled:opacity-50"
                      >
                        {savingConfig ? (
                          <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
                        ) : (
                          <Save className="w-4 h-4 mr-2" />
                        )}
                        Save Configuration
                      </button>
                    </div>
                  </form>
                )}
              </div>
            </div>
          </div>

          {/* Right Column: Execution Logs */}
          <div className="lg:col-span-1">
            <div className="bg-white rounded-xl shadow-sm border border-gray-200 flex flex-col h-[600px]">
              <div className="px-6 py-5 border-b border-gray-200 flex justify-between items-center bg-gray-50 rounded-t-xl">
                <h2 className="text-lg font-medium leading-none flex items-center">
                  <History className="w-5 h-5 mr-2 text-gray-400" />
                  Activity Log
                </h2>
                {logs.length > 0 && (
                  <button 
                    onClick={handleClearLogs}
                    className="text-xs text-gray-500 hover:text-red-500 transition-colors"
                  >
                    Clear
                  </button>
                )}
              </div>
              <div className="flex-1 p-6 overflow-y-auto w-full">
                {logs.length === 0 ? (
                  <div className="flex flex-col items-center justify-center h-full text-center text-gray-500 space-y-3">
                    <History className="w-10 h-10 text-gray-300" />
                    <p className="text-sm">No activity logs yet.<br/>Trigger a sync to see updates.</p>
                  </div>
                ) : (
                  <div className="space-y-4">
                    {logs.map((log) => (
                      <div key={log.id} className="bg-white border text-sm rounded-lg p-3 shadow-sm flex flex-col border-gray-100">
                        <div className="flex items-center justify-between mb-1">
                          <span className="font-semibold text-gray-700 flex flex-row items-center space-x-1">
                            {log.status === "success" ? (
                             <CheckCircle2 className="w-4 h-4 text-green-500 inline mr-1" />
                            ) : (
                             <AlertCircle className="w-4 h-4 text-red-500 inline mr-1" />
                            )}
                            {log.platform}
                          </span>
                          <span className="text-xs text-gray-400">
                            {new Date(log.timestamp).toLocaleTimeString()}
                          </span>
                        </div>
                        <p className={`text-sm ${log.status === 'error' ? 'text-red-600' : 'text-gray-600'}`}>
                          {log.message}
                        </p>
                        {log.generatedText && (
                          <div className="text-xs text-gray-700 mt-2 bg-indigo-50 p-2 rounded border border-indigo-100 whitespace-pre-wrap">
                            <span className="font-semibold block mb-1">AI Generated Post:</span>
                            {log.generatedText}
                          </div>
                        )}
                        {log.postTitle && (
                          <p className="text-xs text-gray-500 mt-2 truncate bg-gray-50 p-1.5 rounded border border-gray-100 italic">
                            Source: {log.postTitle}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

        </div>
      </main>
    </div>
  );
}
