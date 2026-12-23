import { arrayMove } from '@dnd-kit/sortable';
import {
  Activity,
  Download,
  Plus,
  RefreshCw,
  Save,
  Search,
  ShieldAlert,
  Trash2,
  Upload,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { SortableSourceTable } from '@/components/SortableSourceTable';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { useAdminSources } from '@/hooks/useSources';
import {
  deleteAdminSubscription,
  importAdminSources,
  probeAdminSource,
  saveAdminSources,
  syncAdminSources,
} from '@/lib/api';
import { queryClient, queryKeys } from '@/lib/query';
import type { SourceBundle, SourceSubscription, VideoSource } from '@/lib/types';

type StatusFilter = 'all' | 'enabled' | 'disabled' | 'ok' | 'fake-search' | 'error' | 'unchecked';
type SyncMode = 'merge' | 'append' | 'replace';
type AddTab = 'manual' | 'sync' | 'import';

const STATUS_LABELS: Record<StatusFilter, string> = {
  all: '全部状态',
  enabled: '默认启用',
  disabled: '默认关闭',
  ok: '搜索正常',
  'fake-search': '不支持搜索',
  error: '异常 / 空数据',
  unchecked: '未检测',
};

const SYNC_MODE_LABELS: Record<SyncMode, string> = {
  merge: '增量合并（保留本地配置）',
  append: '仅追加新源',
  replace: '完全覆盖',
};

function formatShortUrl(raw: string): string {
  try {
    const u = new URL(raw);
    return u.host + (u.pathname !== '/' ? u.pathname : '');
  } catch {
    return raw;
  }
}

interface SourceFormState {
  id: string;
  name: string;
  api: string;
  detail: string;
  timeoutMs: string;
  retries: string;
  weight: string;
  enabled: boolean;
  proxy: boolean;
}

const EMPTY_FORM: SourceFormState = {
  id: '',
  name: '',
  api: '',
  detail: '',
  timeoutMs: '',
  retries: '',
  weight: '',
  enabled: true,
  proxy: false,
};

export default function SourcesPage() {
  const { data, isLoading, isError, refetch } = useAdminSources();
  const [sources, setSources] = useState<VideoSource[]>([]);
  const [subscriptions, setSubscriptions] = useState<SourceSubscription[]>([]);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  // Filter, selection & probe state
  const [keyword, setKeyword] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [batchDeleteOpen, setBatchDeleteOpen] = useState(false);
  const [probingIds, setProbingIds] = useState<Set<string>>(new Set());
  const [batchProbe, setBatchProbe] = useState<{ done: number; total: number } | null>(null);

  // Unified Add/Sync/Import dialog
  const [addOpen, setAddOpen] = useState(false);
  const [addTab, setAddTab] = useState<AddTab>('manual');
  const [addForm, setAddForm] = useState<SourceFormState>(EMPTY_FORM);
  const [syncUrl, setSyncUrl] = useState('');
  const [syncName, setSyncName] = useState('');
  const [syncMode, setSyncMode] = useState<SyncMode>('merge');
  const [syncProxy, setSyncProxy] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncingSubId, setSyncingSubId] = useState<string | null>(null);
  const [deletingSubId, setDeletingSubId] = useState<string | null>(null);
  const [importText, setImportText] = useState('');
  const [importMode, setImportMode] = useState<SyncMode>('merge');
  const [importing, setImporting] = useState(false);

  // Edit single source dialog
  const [editOpen, setEditOpen] = useState(false);
  const [editingIndex, setEditingIndex] = useState<number>(-1);
  const [editForm, setEditForm] = useState<SourceFormState>(EMPTY_FORM);

  useEffect(() => {
    if (!data) return;
    setSources(data.sources);
    setSubscriptions(data.subscriptions ?? []);
    setDirty(false);
  }, [data]);

  const activeSelectedIds = useMemo(() => {
    if (selectedIds.size === 0) return selectedIds;
    const valid = new Set(sources.map((s) => s.id));
    const pruned = new Set<string>();
    for (const id of selectedIds) {
      if (valid.has(id)) pruned.add(id);
    }
    return pruned;
  }, [selectedIds, sources]);

  const invalidateSources = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.sources }),
      queryClient.invalidateQueries({ queryKey: queryKeys.adminSources }),
    ]);
  };

  const stats = useMemo(() => {
    const total = sources.length;
    const enabled = sources.filter((s) => s.enabled).length;
    const bad = sources.filter((s) =>
      ['fake-search', 'error', 'empty'].includes(s.probe?.status || ''),
    ).length;
    return { total, enabled, disabled: total - enabled, bad };
  }, [sources]);

  const filteredRows = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    return sources
      .map((src, index) => ({ src, index }))
      .filter(({ src }) => {
        if (q && !`${src.name} ${src.id} ${src.api} ${src.detail || ''}`.toLowerCase().includes(q))
          return false;
        if (statusFilter === 'enabled') return src.enabled;
        if (statusFilter === 'disabled') return !src.enabled;
        if (statusFilter === 'ok') return src.probe?.status === 'ok';
        if (statusFilter === 'fake-search') return src.probe?.status === 'fake-search';
        if (statusFilter === 'error') {
          return src.probe?.status === 'error' || src.probe?.status === 'empty';
        }
        if (statusFilter === 'unchecked') return !src.probe?.status;
        return true;
      });
  }, [sources, keyword, statusFilter]);

  const handleSave = async () => {
    setSaving(true);
    try {
      const saved = await saveAdminSources(sources);
      setSources(saved.sources);
      setSubscriptions(saved.subscriptions ?? []);
      setDirty(false);
      await invalidateSources();
      toast.success('视频源配置已保存');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const runSync = async (target: {
    url: string;
    name?: string;
    proxy?: boolean;
    subId?: string;
  }) => {
    const trimmedUrl = target.url.trim();
    if (!trimmedUrl) {
      toast.error('请填写外部配置链接');
      return;
    }
    if (
      syncMode === 'replace' &&
      !window.confirm('完全覆盖会丢失当前自定义源和开关状态，确定继续？')
    ) {
      return;
    }
    setSyncing(true);
    if (target.subId) setSyncingSubId(target.subId);
    try {
      const res = await syncAdminSources({
        url: trimmedUrl,
        name: target.name?.trim() || undefined,
        mode: syncMode,
        proxy: Boolean(target.proxy),
        save: true,
      });
      setSources(res.sources);
      setSubscriptions(res.subscriptions ?? []);
      setDirty(false);
      if (!target.subId) {
        setSyncUrl('');
        setSyncName('');
      }
      setAddOpen(false);
      await invalidateSources();
      toast.success(
        `同步完成（解析 ${res.fetched} 个）：新增 ${res.added} 个，更新 ${res.updated} 个`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '外部链接同步失败');
    } finally {
      setSyncing(false);
      setSyncingSubId(null);
    }
  };

  const handleSync = () => {
    void runSync({ url: syncUrl, name: syncName, proxy: syncProxy });
  };

  const handleDeleteSubscription = async (sub: SourceSubscription) => {
    if (!window.confirm(`确定移除已保存的外部链接「${sub.name}」？（已导入的视频源会保留）`)) {
      return;
    }
    setDeletingSubId(sub.id);
    try {
      const res = await deleteAdminSubscription(sub.id);
      setSubscriptions(res.subscriptions ?? []);
      await queryClient.invalidateQueries({ queryKey: queryKeys.adminSources });
      toast.success('已移除外部链接');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '删除失败');
    } finally {
      setDeletingSubId(null);
    }
  };

  const probeOne = async (index: number) => {
    const src = sources[index];
    if (!src) return;
    setProbingIds((prev) => new Set(prev).add(src.id));
    try {
      const probe = await probeAdminSource(src);
      setSources((prev) => prev.map((item) => (item.id === src.id ? { ...item, probe } : item)));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '检测失败');
    } finally {
      setProbingIds((prev) => {
        const next = new Set(prev);
        next.delete(src.id);
        return next;
      });
    }
  };

  const probeTargets = async (targets: VideoSource[]) => {
    if (batchProbe || targets.length === 0) return;
    setBatchProbe({ done: 0, total: targets.length });
    const queue = [...targets];
    let done = 0;

    const worker = async () => {
      while (queue.length > 0) {
        const src = queue.shift();
        if (!src) break;
        setProbingIds((prev) => new Set(prev).add(src.id));
        try {
          const probe = await probeAdminSource(src);
          setSources((prev) =>
            prev.map((item) => (item.id === src.id ? { ...item, probe } : item)),
          );
        } catch {
          /* continue batch */
        } finally {
          setProbingIds((prev) => {
            const next = new Set(prev);
            next.delete(src.id);
            return next;
          });
        }
        done++;
        setBatchProbe({ done, total: targets.length });
      }
    };

    await Promise.all(Array.from({ length: Math.min(4, targets.length) }, worker));
    setBatchProbe(null);
    await invalidateSources();
    toast.success(`已完成 ${targets.length} 个视频源的搜索能力检测`);
  };

  const handleProbeAll = async () => {
    await probeTargets(filteredRows.map((r) => r.src));
  };

  const handleProbeSelected = async () => {
    const targets = sources.filter((s) => activeSelectedIds.has(s.id));
    await probeTargets(targets);
  };

  const toggleSelectOne = (id: string, checked: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const toggleSelectAllFiltered = (checked: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const { src } of filteredRows) {
        if (checked) next.add(src.id);
        else next.delete(src.id);
      }
      return next;
    });
  };

  const batchSetEnabled = (enabled: boolean) => {
    if (activeSelectedIds.size === 0) return;
    const count = activeSelectedIds.size;
    setSources((prev) =>
      prev.map((item) => (activeSelectedIds.has(item.id) ? { ...item, enabled } : item)),
    );
    setDirty(true);
    toast.success(`已${enabled ? '启用' : '关闭'} ${count} 个视频源，点击“保存更改”生效`);
  };

  const confirmBatchDelete = () => {
    if (activeSelectedIds.size === 0) return;
    const count = activeSelectedIds.size;
    setSources((prev) => prev.filter((item) => !activeSelectedIds.has(item.id)));
    setSelectedIds(new Set());
    setBatchDeleteOpen(false);
    setDirty(true);
    toast.success(`已删除 ${count} 个视频源，点击“保存更改”生效`);
  };

  const handleDisableBad = () => {
    let count = 0;
    const next = sources.map((s) => {
      if (s.enabled && ['fake-search', 'error', 'empty'].includes(s.probe?.status || '')) {
        count++;
        return { ...s, enabled: false };
      }
      return s;
    });
    if (count === 0) {
      toast.info('当前没有需要关闭的假搜索或异常源');
      return;
    }
    setSources(next);
    setDirty(true);
    toast.success(`已关闭 ${count} 个异常源，点击“保存更改”生效`);
  };

  const toggleAll = (enabled: boolean) => {
    setSources((prev) => prev.map((s) => ({ ...s, enabled })));
    setDirty(true);
  };

  const buildSourceFromForm = (f: SourceFormState): VideoSource | null => {
    const id = f.id.trim();
    const name = f.name.trim();
    const api = f.api.trim();
    const detail = f.detail.trim();
    if (!id || !name || !api) {
      toast.error('请填写完整的 ID、名称和 API 地址');
      return null;
    }
    const next: VideoSource = {
      id,
      name,
      api,
      enabled: f.enabled,
      proxy: f.proxy || undefined,
    };
    if (detail && detail !== api) {
      next.detail = detail;
    }
    if (f.timeoutMs.trim() && Number(f.timeoutMs) > 0) {
      next.timeoutMs = Math.max(1000, Math.min(60000, Math.round(Number(f.timeoutMs))));
    }
    if (f.retries.trim() !== '' && Number(f.retries) >= 0) {
      next.retries = Math.max(0, Math.min(5, Math.round(Number(f.retries))));
    }
    if (f.weight.trim() !== '') {
      const parsedWeight = Number.parseInt(f.weight.trim(), 10);
      if (!Number.isNaN(parsedWeight) && parsedWeight !== 0) {
        next.weight = Math.max(-999, Math.min(999, parsedWeight));
      }
    }
    return next;
  };

  const handleAddManual = (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    const next = buildSourceFromForm(addForm);
    if (!next) return;
    if (sources.some((s) => s.id === next.id)) {
      toast.error(`ID 已存在：${next.id}`);
      return;
    }
    setSources((prev) => [next, ...prev]);
    setAddForm(EMPTY_FORM);
    setDirty(true);
    setAddOpen(false);
    toast.success('已添加到列表，请保存更改');
  };

  const openEditor = (index: number) => {
    const s = sources[index];
    if (!s) return;
    setEditingIndex(index);
    setEditForm({
      id: s.id,
      name: s.name,
      api: s.api,
      detail: s.detail || '',
      timeoutMs: s.timeoutMs ? String(s.timeoutMs) : '',
      retries: typeof s.retries === 'number' ? String(s.retries) : '',
      weight: s.weight ? String(s.weight) : '',
      enabled: s.enabled,
      proxy: Boolean(s.proxy),
    });
    setEditOpen(true);
  };

  const handleSaveEdit = (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    const next = buildSourceFromForm(editForm);
    if (!next || editingIndex < 0) return;
    next.probe = sources[editingIndex]?.probe;
    setSources((prev) => prev.map((item, idx) => (idx === editingIndex ? next : item)));
    setDirty(true);
    setEditOpen(false);
  };

  const handleImport = async () => {
    const raw = importText.trim();
    if (!raw) return;
    if (
      importMode === 'replace' &&
      !window.confirm('完全覆盖会丢失当前自定义源和开关状态，确定继续？')
    ) {
      return;
    }
    setImporting(true);
    try {
      const res = await importAdminSources(raw, importMode);
      setSources(res.sources);
      setDirty(false);
      setAddOpen(false);
      setImportText('');
      await invalidateSources();
      toast.success(`导入完成：新增 ${res.added} 个，更新 ${res.updated} 个`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '导入失败');
    } finally {
      setImporting(false);
    }
  };

  const reorderByIds = (activeId: string, overId: string) => {
    setSources((prev) => {
      const oldIndex = prev.findIndex((s) => s.id === activeId);
      const newIndex = prev.findIndex((s) => s.id === overId);
      if (oldIndex < 0 || newIndex < 0 || oldIndex === newIndex) return prev;
      return arrayMove(prev, oldIndex, newIndex);
    });
    setDirty(true);
  };

  const pinToTop = (index: number) => {
    if (index <= 0 || index >= sources.length) return;
    setSources((prev) => arrayMove(prev, index, 0));
    setDirty(true);
  };

  const toggleEnabled = (index: number, enabled: boolean) => {
    setSources((prev) => prev.map((item, idx) => (idx === index ? { ...item, enabled } : item)));
    setDirty(true);
  };

  const updateWeight = (index: number, weight: number) => {
    setSources((prev) =>
      prev.map((item, idx) =>
        idx === index ? { ...item, weight: weight === 0 ? undefined : weight } : item,
      ),
    );
    setDirty(true);
  };

  const deleteRow = (index: number) => {
    const target = sources[index];
    if (!target || !window.confirm(`确定删除视频源「${target.name}」？`)) return;
    setSources((prev) => prev.filter((_, idx) => idx !== index));
    setDirty(true);
  };

  const handleExport = () => {
    const bundle: SourceBundle = {
      version: 1,
      exportedAt: new Date().toISOString(),
      sources: sources.map(({ probe: _probe, ...rest }) => rest),
    };
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'vodhub-sources.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="app-page space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight md:text-2xl">视频源管理</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            拖拽调整列表顺序，搜索结果按独立权重优先、同权重按顺序兜底。
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setAddTab('manual');
              setAddForm(EMPTY_FORM);
              setAddOpen(true);
            }}
          >
            <Plus className="h-4 w-4" />
            添加 / 导入
          </Button>
          <Button size="sm" disabled={!dirty || saving} onClick={handleSave}>
            {saving ? <Spinner className="size-3.5" /> : <Save className="h-4 w-4" />}
            {dirty ? '保存更改' : '已保存'}
          </Button>
        </div>
      </div>

      {/* Compact summary strip */}
      <div className="grid grid-cols-4 divide-x divide-border rounded-lg border border-border bg-card">
        <div className="px-4 py-3">
          <p className="text-xs text-muted-foreground">总数</p>
          <p className="mt-0.5 text-lg font-semibold tabular-nums">{stats.total}</p>
        </div>
        <div className="px-4 py-3">
          <p className="text-xs text-muted-foreground">默认启用</p>
          <p className="mt-0.5 text-lg font-semibold tabular-nums">{stats.enabled}</p>
        </div>
        <div className="px-4 py-3">
          <p className="text-xs text-muted-foreground">默认关闭</p>
          <p className="mt-0.5 text-lg font-semibold tabular-nums">{stats.disabled}</p>
        </div>
        <div className="px-4 py-3">
          <p className="text-xs text-muted-foreground">异常 / 假搜索</p>
          <p className="mt-0.5 text-lg font-semibold tabular-nums">{stats.bad}</p>
        </div>
      </div>

      {/* Filter & batch actions */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-44 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="搜索名称、ID 或接口域名..."
            className="h-8 pl-8 text-sm"
            aria-label="筛选视频源"
          />
        </div>

        <Select
          value={statusFilter}
          onValueChange={(v) => {
            if (v) setStatusFilter(v as StatusFilter);
          }}
        >
          <SelectTrigger className="w-36" aria-label="按状态筛选">
            <SelectValue>{STATUS_LABELS[statusFilter]}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {(Object.entries(STATUS_LABELS) as Array<[StatusFilter, string]>).map(([k, label]) => (
              <SelectItem key={k} value={k}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Button
          variant="outline"
          size="sm"
          disabled={!!batchProbe || filteredRows.length === 0}
          onClick={handleProbeAll}
        >
          {batchProbe ? <Spinner className="size-3.5" /> : <Activity className="h-3.5 w-3.5" />}
          批量检测
        </Button>

        <Button variant="outline" size="sm" disabled={stats.bad === 0} onClick={handleDisableBad}>
          <ShieldAlert className="h-3.5 w-3.5" />
          关闭异常
        </Button>

        <Button
          variant="outline"
          size="sm"
          disabled={sources.length === 0}
          onClick={() => toggleAll(true)}
        >
          全开
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={sources.length === 0}
          onClick={() => toggleAll(false)}
        >
          全关
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={sources.length === 0}
          onClick={handleExport}
          title="导出 vodhub v1 JSON"
        >
          <Download className="h-3.5 w-3.5" />
          导出
        </Button>
      </div>

      {batchProbe && (
        <div className="flex items-center gap-3 rounded-lg border border-border bg-card px-4 py-2.5">
          <Spinner className="size-3.5" />
          <span className="text-xs tabular-nums text-muted-foreground">
            正在检测搜索能力 {batchProbe.done}/{batchProbe.total}
          </span>
          <Progress
            value={batchProbe.total > 0 ? (batchProbe.done / batchProbe.total) * 100 : 0}
            className="h-1.5 flex-1"
          />
        </div>
      )}

      {activeSelectedIds.size > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/25 bg-primary/5 px-3.5 py-2">
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium tabular-nums text-foreground">
              已选 {activeSelectedIds.size} 个源
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setSelectedIds(new Set())}
              className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
            >
              取消选择
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button type="button" variant="outline" size="sm" onClick={() => batchSetEnabled(true)}>
              批量启用
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => batchSetEnabled(false)}
            >
              批量关闭
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={Boolean(batchProbe)}
              onClick={() => void handleProbeSelected()}
            >
              {batchProbe ? <Spinner className="size-3.5" /> : <Activity className="h-3.5 w-3.5" />}
              批量检测
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              onClick={() => setBatchDeleteOpen(true)}
            >
              <Trash2 className="h-3.5 w-3.5" />
              批量删除
            </Button>
          </div>
        </div>
      )}

      {/* Sortable compact table */}
      {isLoading ? (
        <div className="space-y-2 rounded-lg border border-border bg-card p-3">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-10 w-full" />
          ))}
        </div>
      ) : isError ? (
        <Empty className="border border-border bg-card py-14">
          <EmptyHeader>
            <EmptyTitle>视频源加载失败</EmptyTitle>
            <EmptyDescription>
              <Button variant="outline" size="sm" className="mt-3" onClick={() => refetch()}>
                重试
              </Button>
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : filteredRows.length === 0 ? (
        <Empty className="border border-border bg-card py-14">
          <EmptyHeader>
            <EmptyTitle>{sources.length === 0 ? '暂无视频源' : '没有匹配的源'}</EmptyTitle>
            <EmptyDescription>
              {sources.length === 0
                ? '点击右上角“添加 / 导入”可填写外部配置链接、手动新增或导入配置'
                : '换个筛选条件试试'}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <SortableSourceTable
          rows={filteredRows}
          selectedIds={activeSelectedIds}
          dragDisabled={keyword.trim() !== '' || statusFilter !== 'all'}
          probingIds={probingIds}
          onToggleSelect={toggleSelectOne}
          onToggleSelectAll={toggleSelectAllFiltered}
          onReorder={reorderByIds}
          onToggleEnabled={toggleEnabled}
          onWeightChange={updateWeight}
          onPinTop={pinToTop}
          onProbe={probeOne}
          onEdit={openEditor}
          onDelete={deleteRow}
        />
      )}

      {/* Add / Sync / Import Dialog with fixed tab height */}
      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>添加与导入视频源</DialogTitle>
            <DialogDescription>
              支持手动新增单源、添加外部订阅链接拉取或粘贴配置批量导入。
            </DialogDescription>
          </DialogHeader>

          <Tabs value={addTab} onValueChange={(v) => setAddTab(v as AddTab)}>
            <TabsList className="grid w-full grid-cols-3">
              <TabsTrigger value="manual">手动添加</TabsTrigger>
              <TabsTrigger value="sync">外部订阅</TabsTrigger>
              <TabsTrigger value="import">导入配置</TabsTrigger>
            </TabsList>

            {/* Fixed-height body prevents layout jump when switching tabs */}
            <div className="mt-3 h-96 overflow-hidden">
              <TabsContent value="manual" className="m-0 flex h-full flex-col overflow-hidden">
                <form
                  onSubmit={handleAddManual}
                  className="flex h-full min-h-0 flex-col overflow-hidden"
                >
                  <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-0.5 py-0.5">
                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <Label htmlFor="add-id">ID（唯一标识）</Label>
                        <Input
                          id="add-id"
                          required
                          value={addForm.id}
                          onChange={(e) => setAddForm((f) => ({ ...f, id: e.target.value }))}
                          placeholder="例如 dyttzy"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="add-name">名称</Label>
                        <Input
                          id="add-name"
                          required
                          value={addForm.name}
                          onChange={(e) => setAddForm((f) => ({ ...f, name: e.target.value }))}
                          placeholder="例如 电影天堂"
                        />
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="add-api">API 地址</Label>
                      <Input
                        id="add-api"
                        type="url"
                        required
                        value={addForm.api}
                        onChange={(e) => setAddForm((f) => ({ ...f, api: e.target.value }))}
                        placeholder="https://example.com/api.php/provide/vod"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="add-detail">详情地址（可选）</Label>
                      <Input
                        id="add-detail"
                        type="url"
                        value={addForm.detail}
                        onChange={(e) => setAddForm((f) => ({ ...f, detail: e.target.value }))}
                        placeholder="留空则默认使用 API 地址"
                      />
                    </div>

                    <div className="grid grid-cols-3 gap-3">
                      <div className="space-y-1.5">
                        <Label htmlFor="add-weight">搜索权重</Label>
                        <Input
                          id="add-weight"
                          type="number"
                          min={-999}
                          max={999}
                          value={addForm.weight}
                          onChange={(e) => setAddForm((f) => ({ ...f, weight: e.target.value }))}
                          placeholder="0"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="add-timeout">超时 (ms)</Label>
                        <Input
                          id="add-timeout"
                          type="number"
                          min={1000}
                          max={60000}
                          step={500}
                          value={addForm.timeoutMs}
                          onChange={(e) => setAddForm((f) => ({ ...f, timeoutMs: e.target.value }))}
                          placeholder="10000"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="add-retries">重试次数</Label>
                        <Input
                          id="add-retries"
                          type="number"
                          min={0}
                          max={5}
                          value={addForm.retries}
                          onChange={(e) => setAddForm((f) => ({ ...f, retries: e.target.value }))}
                          placeholder="1"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div className="flex items-center justify-between rounded-md border border-border px-3 py-2">
                        <Label htmlFor="add-enabled" className="cursor-pointer text-sm">
                          默认启用
                        </Label>
                        <Switch
                          id="add-enabled"
                          size="sm"
                          checked={addForm.enabled}
                          onCheckedChange={(checked) =>
                            setAddForm((f) => ({ ...f, enabled: checked }))
                          }
                        />
                      </div>
                      <div
                        className="flex items-center justify-between rounded-md border border-border px-3 py-2"
                        title={
                          data?.hasUpstreamProxy
                            ? '仅搜索与详情 API 请求走 UPSTREAM_PROXY，视频播放仍由浏览器直连'
                            : '需在环境变量配置 UPSTREAM_PROXY 后生效'
                        }
                      >
                        <Label htmlFor="add-proxy" className="cursor-pointer text-sm">
                          API 走代理
                        </Label>
                        <Switch
                          id="add-proxy"
                          size="sm"
                          checked={addForm.proxy}
                          onCheckedChange={(checked) =>
                            setAddForm((f) => ({ ...f, proxy: checked }))
                          }
                        />
                      </div>
                    </div>
                  </div>

                  <div className="mt-3 flex shrink-0 justify-end gap-2 border-t border-border pt-3">
                    <Button type="button" variant="outline" onClick={() => setAddOpen(false)}>
                      取消
                    </Button>
                    <Button type="submit">添加到列表</Button>
                  </div>
                </form>
              </TabsContent>

              <TabsContent value="sync" className="m-0 flex h-full flex-col overflow-hidden">
                <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-0.5 py-0.5">
                  <div className="space-y-1.5">
                    <Label htmlFor="sync-url">外部配置链接 (URL)</Label>
                    <Input
                      id="sync-url"
                      type="url"
                      value={syncUrl}
                      onChange={(e) => setSyncUrl(e.target.value)}
                      placeholder="https://example.com/sources.json 或 .txt 订阅"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <Label htmlFor="sync-name">备注名称（可选）</Label>
                      <Input
                        id="sync-name"
                        value={syncName}
                        onChange={(e) => setSyncName(e.target.value)}
                        placeholder="留空自动取域名"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label>合并策略</Label>
                      <Select
                        value={syncMode}
                        onValueChange={(v) => {
                          if (v) setSyncMode(v as SyncMode);
                        }}
                      >
                        <SelectTrigger className="w-full">
                          <SelectValue>{SYNC_MODE_LABELS[syncMode]}</SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          {(Object.entries(SYNC_MODE_LABELS) as Array<[SyncMode, string]>).map(
                            ([k, label]) => (
                              <SelectItem key={k} value={k}>
                                {label}
                              </SelectItem>
                            ),
                          )}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  <div
                    className="flex items-center justify-between rounded-md border border-border px-3 py-2"
                    title={
                      data?.hasUpstreamProxy
                        ? '拉取此外部配置链接时走 UPSTREAM_PROXY'
                        : '需在环境变量配置 UPSTREAM_PROXY 后生效'
                    }
                  >
                    <Label htmlFor="sync-proxy" className="cursor-pointer text-sm">
                      拉取走代理
                    </Label>
                    <Switch
                      id="sync-proxy"
                      size="sm"
                      checked={syncProxy}
                      onCheckedChange={setSyncProxy}
                    />
                  </div>

                  <p className="text-xs leading-relaxed text-muted-foreground">
                    支持解析 vodhub v1 配置、常见 api_site 对象格式及 Base58
                    订阅文本；增量合并会保留本地权重、开关、代理与排序。
                  </p>

                  {subscriptions.length > 0 && (
                    <div className="space-y-1.5 pt-1">
                      <p className="text-xs font-medium text-muted-foreground">
                        已保存的外部链接（{subscriptions.length}）
                      </p>
                      <ul className="space-y-1.5">
                        {subscriptions.map((sub) => (
                          <li
                            key={sub.id}
                            className="flex items-center justify-between gap-2 rounded-md border border-border bg-muted/25 px-3 py-2"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className="truncate text-sm font-medium">{sub.name}</span>
                                {sub.proxy && (
                                  <Badge
                                    variant="outline"
                                    className="shrink-0 text-[10px] text-muted-foreground"
                                  >
                                    代理
                                  </Badge>
                                )}
                              </div>
                              <p
                                className="truncate font-mono text-xs text-muted-foreground"
                                title={sub.url}
                              >
                                {formatShortUrl(sub.url)}
                                {sub.lastCount ? ` · ${sub.lastCount} 个源` : ''}
                              </p>
                            </div>
                            <div className="flex shrink-0 items-center gap-1">
                              <Button
                                type="button"
                                variant="outline"
                                size="icon-sm"
                                disabled={syncing || deletingSubId === sub.id}
                                onClick={() =>
                                  void runSync({
                                    url: sub.url,
                                    name: sub.name,
                                    proxy: sub.proxy,
                                    subId: sub.id,
                                  })
                                }
                                title="按当前合并策略重新同步"
                                aria-label={`同步 ${sub.name}`}
                              >
                                {syncingSubId === sub.id ? (
                                  <Spinner className="size-3.5" />
                                ) : (
                                  <RefreshCw className="h-3.5 w-3.5" />
                                )}
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon-sm"
                                disabled={syncing || deletingSubId === sub.id}
                                onClick={() => void handleDeleteSubscription(sub)}
                                title="移除此链接"
                                aria-label={`删除 ${sub.name}`}
                                className="text-muted-foreground hover:text-destructive"
                              >
                                {deletingSubId === sub.id ? (
                                  <Spinner className="size-3.5" />
                                ) : (
                                  <Trash2 className="h-3.5 w-3.5" />
                                )}
                              </Button>
                            </div>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>

                <div className="mt-3 flex shrink-0 justify-end gap-2 border-t border-border pt-3">
                  <Button type="button" variant="outline" onClick={() => setAddOpen(false)}>
                    取消
                  </Button>
                  <Button disabled={syncing || !syncUrl.trim()} onClick={handleSync}>
                    {syncing && !syncingSubId ? (
                      <Spinner className="size-3.5" />
                    ) : (
                      <RefreshCw className="h-4 w-4" />
                    )}
                    拉取并同步
                  </Button>
                </div>
              </TabsContent>

              <TabsContent value="import" className="m-0 flex h-full flex-col overflow-hidden">
                <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-hidden px-0.5 py-0.5">
                  <div className="flex shrink-0 items-center justify-between gap-3">
                    <Label htmlFor="import-content">配置内容（JSON 或 Base58）</Label>
                    <Select
                      value={importMode}
                      onValueChange={(v) => {
                        if (v) setImportMode(v as SyncMode);
                      }}
                    >
                      <SelectTrigger className="h-8 w-44" aria-label="导入合并策略">
                        <SelectValue>{SYNC_MODE_LABELS[importMode]}</SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {(Object.entries(SYNC_MODE_LABELS) as Array<[SyncMode, string]>).map(
                          ([k, label]) => (
                            <SelectItem key={k} value={k}>
                              {label}
                            </SelectItem>
                          ),
                        )}
                      </SelectContent>
                    </Select>
                  </div>
                  <Textarea
                    id="import-content"
                    value={importText}
                    onChange={(e) => setImportText(e.target.value)}
                    placeholder='{"version":1,"sources":[{"id":"demo","name":"示例","api":"https://example.com/api.php/provide/vod","enabled":true}]}'
                    className="min-h-0 flex-1 resize-none overflow-y-auto field-sizing-fixed font-mono text-xs"
                  />
                </div>
                <div className="mt-3 flex shrink-0 justify-end gap-2 border-t border-border pt-3">
                  <Button type="button" variant="outline" onClick={() => setAddOpen(false)}>
                    取消
                  </Button>
                  <Button disabled={importing || !importText.trim()} onClick={handleImport}>
                    {importing ? <Spinner className="size-3.5" /> : <Upload className="h-4 w-4" />}
                    导入配置
                  </Button>
                </div>
              </TabsContent>
            </div>
          </Tabs>
        </DialogContent>
      </Dialog>

      {/* Edit single source Dialog */}
      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>编辑视频源</DialogTitle>
            <DialogDescription>修改完成后点击页面右上角「保存更改」生效。</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveEdit} className="flex flex-col gap-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="edit-id">ID（不可修改）</Label>
                <Input id="edit-id" disabled value={editForm.id} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="edit-name">名称</Label>
                <Input
                  id="edit-name"
                  required
                  value={editForm.name}
                  onChange={(e) => setEditForm((f) => ({ ...f, name: e.target.value }))}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="edit-api">API 地址</Label>
              <Input
                id="edit-api"
                type="url"
                required
                value={editForm.api}
                onChange={(e) => setEditForm((f) => ({ ...f, api: e.target.value }))}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="edit-detail">详情地址（可选）</Label>
              <Input
                id="edit-detail"
                type="url"
                value={editForm.detail}
                onChange={(e) => setEditForm((f) => ({ ...f, detail: e.target.value }))}
                placeholder="留空则默认使用 API 地址"
              />
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="edit-weight">搜索权重</Label>
                <Input
                  id="edit-weight"
                  type="number"
                  min={-999}
                  max={999}
                  value={editForm.weight}
                  onChange={(e) => setEditForm((f) => ({ ...f, weight: e.target.value }))}
                  placeholder="0"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="edit-timeout">超时 (ms)</Label>
                <Input
                  id="edit-timeout"
                  type="number"
                  min={1000}
                  max={60000}
                  step={500}
                  value={editForm.timeoutMs}
                  onChange={(e) => setEditForm((f) => ({ ...f, timeoutMs: e.target.value }))}
                  placeholder="10000"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="edit-retries">重试次数</Label>
                <Input
                  id="edit-retries"
                  type="number"
                  min={0}
                  max={5}
                  value={editForm.retries}
                  onChange={(e) => setEditForm((f) => ({ ...f, retries: e.target.value }))}
                  placeholder="1"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="flex items-center justify-between rounded-md border border-border px-3 py-2">
                <Label htmlFor="edit-enabled" className="cursor-pointer text-sm">
                  默认启用
                </Label>
                <Switch
                  id="edit-enabled"
                  size="sm"
                  checked={editForm.enabled}
                  onCheckedChange={(checked) => setEditForm((f) => ({ ...f, enabled: checked }))}
                />
              </div>
              <div
                className="flex items-center justify-between rounded-md border border-border px-3 py-2"
                title={
                  data?.hasUpstreamProxy
                    ? '仅搜索与详情 API 请求走 UPSTREAM_PROXY，视频播放仍由浏览器直连'
                    : '需在环境变量配置 UPSTREAM_PROXY 后生效'
                }
              >
                <Label htmlFor="edit-proxy" className="cursor-pointer text-sm">
                  API 走代理
                </Label>
                <Switch
                  id="edit-proxy"
                  size="sm"
                  checked={editForm.proxy}
                  onCheckedChange={(checked) => setEditForm((f) => ({ ...f, proxy: checked }))}
                />
              </div>
            </div>

            <DialogFooter className="mt-2">
              <Button type="button" variant="outline" onClick={() => setEditOpen(false)}>
                取消
              </Button>
              <Button type="submit">确定</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Batch delete confirmation Dialog */}
      <Dialog open={batchDeleteOpen} onOpenChange={setBatchDeleteOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>确认批量删除</DialogTitle>
            <DialogDescription>
              将从列表中移除已选中的 {activeSelectedIds.size}{' '}
              个视频源，点击页面右上角「保存更改」后正式生效。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setBatchDeleteOpen(false)}>
              取消
            </Button>
            <Button type="button" variant="destructive" onClick={confirmBatchDelete}>
              确认删除
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
