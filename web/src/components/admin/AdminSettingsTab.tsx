import { Eye, EyeOff, Save } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { Textarea } from '@/components/ui/textarea';
import { useAdminSettings } from '@/hooks/useAdmin';
import { saveAdminSettings } from '@/lib/api';
import { queryClient, queryKeys } from '@/lib/query';

interface FormState {
  siteName: string;
  announcementTitle: string;
  announcement: string;
  accessPassword: string;
  searchConcurrency: string;
  searchTimeoutSeconds: string;
  upstreamProxy: string;
  imageProxyAllowedHosts: string;
}

const EMPTY_FORM: FormState = {
  siteName: 'vodhub',
  announcementTitle: '',
  announcement: '',
  accessPassword: '',
  searchConcurrency: '5',
  searchTimeoutSeconds: '15',
  upstreamProxy: '',
  imageProxyAllowedHosts: '',
};

export function AdminSettingsTab() {
  const { data, isLoading, isError, refetch } = useAdminSettings(true);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [showPassword, setShowPassword] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!data) return;
    setForm({
      siteName: data.siteName || 'vodhub',
      announcementTitle: data.announcementTitle || '',
      announcement: data.announcement || '',
      accessPassword: data.accessPassword || '',
      searchConcurrency: String(data.searchConcurrency ?? 5),
      searchTimeoutSeconds: String(data.searchTimeoutSeconds ?? 15),
      upstreamProxy: data.upstreamProxy || '',
      imageProxyAllowedHosts: (data.imageProxyAllowedHosts ?? []).join(', '),
    });
  }, [data]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const hosts = form.imageProxyAllowedHosts
        .split(/[\n,]/)
        .map((s) => s.trim())
        .filter(Boolean);
      const concurrency = Math.max(
        1,
        Math.min(20, Number.parseInt(form.searchConcurrency, 10) || 5),
      );
      const timeout = Math.max(
        3,
        Math.min(60, Number.parseInt(form.searchTimeoutSeconds, 10) || 15),
      );
      await saveAdminSettings({
        siteName: form.siteName.trim() || 'vodhub',
        announcementTitle: form.announcementTitle.trim(),
        announcement: form.announcement.trim(),
        accessPassword: form.accessPassword.trim(),
        searchConcurrency: concurrency,
        searchTimeoutSeconds: timeout,
        upstreamProxy: form.upstreamProxy.trim(),
        imageProxyAllowedHosts: hosts,
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.adminSettings }),
        queryClient.invalidateQueries({ queryKey: queryKeys.adminSources }),
        queryClient.invalidateQueries({ queryKey: queryKeys.site }),
      ]);
      toast.success('系统设置已保存并立即生效');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-44 w-full rounded-lg" />
        <Skeleton className="h-32 w-full rounded-lg" />
        <Skeleton className="h-44 w-full rounded-lg" />
      </div>
    );
  }

  if (isError) {
    return (
      <Card>
        <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
          <p className="text-sm font-medium">系统设置加载失败</p>
          <Button type="button" variant="outline" size="sm" onClick={() => void refetch()}>
            重试
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-5">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">站点信息</CardTitle>
          <CardDescription>修改后前台标题与公告立即更新，无需重启服务。</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="settings-site-name">站点名称</Label>
              <Input
                id="settings-site-name"
                value={form.siteName}
                onChange={(e) => setForm((f) => ({ ...f, siteName: e.target.value }))}
                placeholder="vodhub"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="settings-ann-title">公告标题（可选）</Label>
              <Input
                id="settings-ann-title"
                value={form.announcementTitle}
                onChange={(e) => setForm((f) => ({ ...f, announcementTitle: e.target.value }))}
                placeholder="例如：更新通知"
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="settings-ann-body">公告内容（留空不显示）</Label>
            <Textarea
              id="settings-ann-body"
              rows={3}
              value={form.announcement}
              onChange={(e) => setForm((f) => ({ ...f, announcement: e.target.value }))}
              placeholder="输入首页顶部展示的公告内容..."
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">访问控制</CardTitle>
          <CardDescription>
            管理员密码与签名密钥仍由环境变量管理；访客密码支持在此处热更新，留空表示关闭访客登录。
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="max-w-sm space-y-1.5">
            <Label htmlFor="settings-access-password">访客密码</Label>
            <div className="flex items-center gap-2">
              <Input
                id="settings-access-password"
                type={showPassword ? 'text' : 'password'}
                value={form.accessPassword}
                onChange={(e) => setForm((f) => ({ ...f, accessPassword: e.target.value }))}
                placeholder="留空则仅管理员可登录"
                autoComplete="new-password"
              />
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label={showPassword ? '隐藏密码' : '显示密码'}
                onClick={() => setShowPassword((v) => !v)}
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">搜索与网络</CardTitle>
          <CardDescription>
            上游代理仅用于勾选「API 走代理」的视频源元数据请求，视频播放流量始终由浏览器直连。
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="settings-concurrency">搜索并发数（1–20）</Label>
              <Input
                id="settings-concurrency"
                type="number"
                min={1}
                max={20}
                value={form.searchConcurrency}
                onChange={(e) => setForm((f) => ({ ...f, searchConcurrency: e.target.value }))}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="settings-timeout">搜索总超时（秒，3–60）</Label>
              <Input
                id="settings-timeout"
                type="number"
                min={3}
                max={60}
                value={form.searchTimeoutSeconds}
                onChange={(e) => setForm((f) => ({ ...f, searchTimeoutSeconds: e.target.value }))}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="settings-upstream-proxy">上游 API 代理地址（可选）</Label>
            <Input
              id="settings-upstream-proxy"
              value={form.upstreamProxy}
              onChange={(e) => setForm((f) => ({ ...f, upstreamProxy: e.target.value }))}
              placeholder="http://127.0.0.1:7890 或 socks5://127.0.0.1:1080"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="settings-image-hosts">图片代理额外允许域名（逗号分隔，可选）</Label>
            <Input
              id="settings-image-hosts"
              value={form.imageProxyAllowedHosts}
              onChange={(e) => setForm((f) => ({ ...f, imageProxyAllowedHosts: e.target.value }))}
              placeholder="例如：cdn.example.com"
            />
            <p className="text-xs text-muted-foreground">
              豆瓣域名（doubanio.com / douban.com）已默认内置允许，无需重复填写。
            </p>
          </div>
        </CardContent>
      </Card>

      <div className="flex justify-end">
        <Button type="submit" disabled={saving} className="gap-1.5">
          {saving ? <Spinner className="size-3.5" /> : <Save className="h-4 w-4" />}
          保存设置
        </Button>
      </div>
    </form>
  );
}
