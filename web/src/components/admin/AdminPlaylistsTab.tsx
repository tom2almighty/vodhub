import { ArrowDown, ArrowUp, Pencil, Plus, RotateCcw, Save, Search, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { PosterImage } from '@/components/media/PosterImage';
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
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useAdminPlaylists } from '@/hooks/useAdmin';
import {
  resetAdminPlaylists,
  resolveAdminDoubanPersonage,
  saveAdminPlaylists,
  searchAdminDoubanPlaylists,
} from '@/lib/api';
import { queryClient, queryKeys } from '@/lib/query';
import type { PlaylistConfig, PlaylistSearchHit, PlaylistSourceType } from '@/lib/types';

const SOURCE_TYPE_LABELS: Record<PlaylistSourceType, string> = {
  collection: '豆瓣官方榜单 (collection)',
  celebrity: '豆瓣影人作品 (celebrity)',
};

const EMPTY_FORM: PlaylistConfig = {
  id: '',
  name: '',
  sourceType: 'collection',
  targetId: '',
  cover: '',
  roleFilter: '',
  description: '',
};

const COLLECTION_URL_RE = /\/subject_collection\/([a-zA-Z0-9_-]+)/;
const CELEBRITY_URL_RE = /\/celebrity\/(\d+)/;
const PERSONAGE_URL_RE = /\/personage\/(\d+)/;
const ROLE_PRESETS = [
  { value: '', label: '全部' },
  { value: '导演', label: '导演' },
  { value: '演员', label: '演员' },
  { value: '编剧', label: '编剧' },
  { value: '制片人', label: '制片人' },
];

export function AdminPlaylistsTab() {
  const { data, isLoading, isError, refetch } = useAdminPlaylists(true);
  const [items, setItems] = useState<PlaylistConfig[]>([]);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [resetting, setResetting] = useState(false);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editIndex, setEditIndex] = useState(-1);
  const [form, setForm] = useState<PlaylistConfig>(EMPTY_FORM);

  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchHits, setSearchHits] = useState<PlaylistSearchHit[]>([]);
  const [resolvingPersonage, setResolvingPersonage] = useState(false);
  const resolveSeqRef = useRef(0);

  useEffect(() => {
    if (!data) return;
    setItems(data);
    setDirty(false);
  }, [data]);

  const invalidate = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.adminPlaylists }),
      queryClient.invalidateQueries({ queryKey: queryKeys.playlists }),
    ]);
  };

  const openAdd = () => {
    setEditIndex(-1);
    setForm(EMPTY_FORM);
    setSearchQuery('');
    setSearchHits([]);
    setDialogOpen(true);
  };

  const openEdit = (idx: number) => {
    const target = items[idx];
    if (!target) return;
    setEditIndex(idx);
    setForm({ ...target });
    setSearchQuery('');
    setSearchHits([]);
    setDialogOpen(true);
  };

  const handleSearchDouban = async () => {
    const q = searchQuery.trim();
    if (!q) return;
    setSearching(true);
    try {
      const hits = await searchAdminDoubanPlaylists(q);
      setSearchHits(hits);
      if (hits.length === 0) toast.info('未搜到匹配的豆瓣官方榜单或影人');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '搜索豆瓣失败');
    } finally {
      setSearching(false);
    }
  };

  const applySearchHit = (hit: PlaylistSearchHit) => {
    setForm((prev) => ({
      ...prev,
      name: hit.title,
      sourceType: hit.sourceType,
      targetId: hit.targetId,
      cover: hit.cover || prev.cover || '',
      roleFilter: hit.sourceType === 'celebrity' ? prev.roleFilter || '' : '',
      description: prev.description || hit.subtitle || '',
    }));
    setSearchHits([]);
    toast.success(`已填入「${hit.title}」`);
  };

  const handleTargetIdChange = (raw: string) => {
    const colMatch = raw.match(COLLECTION_URL_RE);
    if (colMatch) {
      setForm((f) => ({ ...f, sourceType: 'collection', targetId: colMatch[1] }));
      toast.success(`已识别官方榜单 ID：${colMatch[1]}`);
      return;
    }
    const celMatch = raw.match(CELEBRITY_URL_RE);
    if (celMatch) {
      setForm((f) => ({
        ...f,
        sourceType: 'celebrity',
        targetId: celMatch[1],
      }));
      toast.success(`已识别影人 ID：${celMatch[1]}`);
      return;
    }
    const perMatch = raw.match(PERSONAGE_URL_RE);
    if (perMatch) {
      const personageId = perMatch[1];
      const seq = ++resolveSeqRef.current;
      setForm((f) => ({ ...f, sourceType: 'celebrity', targetId: personageId }));
      setResolvingPersonage(true);
      void resolveAdminDoubanPersonage(personageId)
        .then((info) => {
          if (resolveSeqRef.current !== seq) return;
          setForm((f) => ({
            ...f,
            sourceType: 'celebrity',
            targetId: info.celebrityId,
            name: f.name.trim() ? f.name : info.name,
            cover: f.cover?.trim() ? f.cover : info.cover || '',
          }));
          toast.success(`已将 personage ${personageId} 解析为影人 ID：${info.celebrityId}`);
        })
        .catch((err) => {
          if (resolveSeqRef.current !== seq) return;
          toast.error(err instanceof Error ? err.message : '解析豆瓣人物 ID 失败');
        })
        .finally(() => {
          if (resolveSeqRef.current === seq) setResolvingPersonage(false);
        });
      return;
    }
    setForm((f) => ({ ...f, targetId: raw }));
  };

  const handleApplyForm = (e: React.FormEvent) => {
    e.preventDefault();
    const name = form.name.trim();
    const targetId = form.targetId.trim();
    if (!name || !targetId) {
      toast.error('请填写片单名称和目标 ID');
      return;
    }
    const nextItem: PlaylistConfig = {
      id: form.id.trim(),
      name,
      sourceType: form.sourceType,
      targetId,
      cover: form.cover?.trim() || undefined,
      roleFilter:
        form.sourceType === 'celebrity' ? form.roleFilter?.trim() || undefined : undefined,
      description: form.description?.trim() || undefined,
    };
    if (editIndex >= 0) {
      setItems((prev) => prev.map((it, i) => (i === editIndex ? nextItem : it)));
    } else {
      setItems((prev) => [...prev, nextItem]);
    }
    setDirty(true);
    setDialogOpen(false);
  };

  const move = (idx: number, delta: number) => {
    const target = idx + delta;
    if (target < 0 || target >= items.length) return;
    setItems((prev) => {
      const next = [...prev];
      const [moved] = next.splice(idx, 1);
      next.splice(target, 0, moved);
      return next;
    });
    setDirty(true);
  };

  const remove = (idx: number) => {
    setItems((prev) => prev.filter((_, i) => i !== idx));
    setDirty(true);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const saved = await saveAdminPlaylists(items);
      setItems(saved);
      setDirty(false);
      await invalidate();
      toast.success('推荐片单已保存');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    setResetting(true);
    try {
      const saved = await resetAdminPlaylists();
      setItems(saved);
      setDirty(false);
      setResetOpen(false);
      await invalidate();
      toast.success('已恢复默认推荐片单');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '恢复失败');
    } finally {
      setResetting(false);
    }
  };

  if (isLoading) {
    return <Skeleton className="h-72 w-full rounded-lg" />;
  }

  if (isError) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-lg border border-border bg-card py-12 text-center">
        <p className="text-sm font-medium">片单配置加载失败</p>
        <Button type="button" variant="outline" size="sm" onClick={() => void refetch()}>
          重试
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          前台统一按此顺序以封面墙展示；新增弹窗支持搜索豆瓣官方片单或直接粘贴豆瓣链接自动提取 ID。
        </p>
        <div className="flex items-center gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => setResetOpen(true)}>
            <RotateCcw className="h-3.5 w-3.5" />
            恢复默认
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={openAdd}>
            <Plus className="h-3.5 w-3.5" />
            新增片单
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={!dirty || saving}
            onClick={() => void handleSave()}
          >
            {saving ? <Spinner className="size-3.5" /> : <Save className="h-3.5 w-3.5" />}
            {dirty ? '保存片单' : '已保存'}
          </Button>
        </div>
      </div>

      <div className="overflow-hidden rounded-lg border border-border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>名称</TableHead>
              <TableHead className="w-28">来源类型</TableHead>
              <TableHead className="w-40">目标 ID</TableHead>
              <TableHead className="w-24">角色筛选</TableHead>
              <TableHead className="w-36 text-right">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} className="py-10 text-center text-sm text-muted-foreground">
                  暂无片单配置，点击右上角「新增片单」或「恢复默认」
                </TableCell>
              </TableRow>
            ) : (
              items.map((pl, idx) => (
                <TableRow key={pl.id || `${pl.sourceType}:${pl.targetId}:${idx}`}>
                  <TableCell>
                    <div className="font-medium">{pl.name}</div>
                    {pl.description && (
                      <div className="max-w-xs truncate text-xs text-muted-foreground">
                        {pl.description}
                      </div>
                    )}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {pl.sourceType === 'collection' ? '官方榜单' : '影人作品'}
                  </TableCell>
                  <TableCell className="font-mono text-xs">{pl.targetId}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {pl.roleFilter || '全部'}
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="inline-flex items-center gap-0.5">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label="上移"
                        disabled={idx === 0}
                        onClick={() => move(idx, -1)}
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label="下移"
                        disabled={idx === items.length - 1}
                        onClick={() => move(idx, 1)}
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label="编辑"
                        onClick={() => openEdit(idx)}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label="删除"
                        onClick={() => remove(idx)}
                        className="text-muted-foreground hover:text-destructive"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{editIndex >= 0 ? '编辑片单' : '新增片单'}</DialogTitle>
            <DialogDescription>
              可搜索豆瓣官方榜单或影人自动填入，或在目标 ID 中粘贴豆瓣榜单 / celebrity / personage
              链接。
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2 rounded-md border border-border bg-muted/25 p-3">
            <Label htmlFor="pl-douban-search" className="text-xs text-muted-foreground">
              搜索豆瓣官方榜单 / 影人
            </Label>
            <div className="flex items-center gap-2">
              <Input
                id="pl-douban-search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleSearchDouban();
                  }
                }}
                placeholder="例如：2026评分最高华语电影、诺兰、梁朝伟"
                className="h-8 text-sm"
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={searching || !searchQuery.trim()}
                onClick={() => void handleSearchDouban()}
                className="h-8 shrink-0 gap-1"
              >
                {searching ? <Spinner className="size-3.5" /> : <Search className="h-3.5 w-3.5" />}
                搜索
              </Button>
            </div>
            {searchHits.length > 0 && (
              <ul className="max-h-48 space-y-1.5 overflow-y-auto pt-1">
                {searchHits.map((hit) => (
                  <li key={hit.id}>
                    <button
                      type="button"
                      onClick={() => applySearchHit(hit)}
                      className="flex w-full cursor-pointer items-center gap-2.5 rounded-md border border-border bg-card p-2 text-left transition-colors hover:bg-accent"
                    >
                      <div className="relative h-12 w-9 shrink-0 overflow-hidden rounded bg-muted">
                        {hit.cover && <PosterImage src={hit.cover} alt={hit.title} />}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-sm font-medium">{hit.title}</span>
                          <Badge variant="secondary" className="shrink-0 text-xs">
                            {hit.sourceType === 'celebrity' ? '影人' : '官方榜单'}
                          </Badge>
                        </div>
                        <div className="truncate font-mono text-xs text-muted-foreground">
                          {hit.targetId}
                          {hit.subtitle ? ` · ${hit.subtitle}` : ''}
                        </div>
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <form onSubmit={handleApplyForm} className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="pl-name">片单名称</Label>
              <Input
                id="pl-name"
                required
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="例如：克里斯托弗·诺兰主要导演电影"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>接口类型</Label>
                <Select
                  value={form.sourceType}
                  onValueChange={(v) => {
                    if (v === 'collection' || v === 'celebrity') {
                      setForm((f) => ({ ...f, sourceType: v }));
                    }
                  }}
                >
                  <SelectTrigger>
                    <SelectValue>{SOURCE_TYPE_LABELS[form.sourceType]}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="collection">豆瓣官方榜单 (collection)</SelectItem>
                    <SelectItem value="celebrity">豆瓣影人作品 (celebrity)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="pl-target">目标 ID 或豆瓣链接</Label>
                <Input
                  id="pl-target"
                  required
                  value={form.targetId}
                  onChange={(e) => handleTargetIdChange(e.target.value)}
                  placeholder={
                    form.sourceType === 'collection'
                      ? 'movie_top250 或粘贴链接'
                      : '1054524 或粘贴 personage 链接'
                  }
                />
                {resolvingPersonage && (
                  <p className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                    <Spinner className="size-3" />
                    正在解析影人 ID...
                  </p>
                )}
              </div>
            </div>

            {form.sourceType === 'celebrity' && (
              <div className="space-y-1.5">
                <Label htmlFor="pl-role">默认角色筛选（可选）</Label>
                <Input
                  id="pl-role"
                  value={form.roleFilter || ''}
                  onChange={(e) => setForm((f) => ({ ...f, roleFilter: e.target.value }))}
                  placeholder="留空不限制，例如：导演、演员"
                />
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  {ROLE_PRESETS.map((preset) => {
                    const active = (form.roleFilter || '').trim() === preset.value;
                    return (
                      <Button
                        key={preset.label}
                        type="button"
                        size="xs"
                        variant={active ? 'default' : 'outline'}
                        onClick={() => setForm((f) => ({ ...f, roleFilter: preset.value }))}
                      >
                        {preset.label}
                      </Button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="pl-cover">封面 URL（可选，留空自动获取）</Label>
              <Input
                id="pl-cover"
                type="url"
                value={form.cover || ''}
                onChange={(e) => setForm((f) => ({ ...f, cover: e.target.value }))}
                placeholder="https://..."
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="pl-desc">简介（可选）</Label>
              <Input
                id="pl-desc"
                value={form.description || ''}
                onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                placeholder="展示在片单详情顶部"
              />
            </div>

            <DialogFooter className="mt-2">
              <Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>
                取消
              </Button>
              <Button type="submit" disabled={resolvingPersonage}>
                {resolvingPersonage && <Spinner className="size-3.5" />}
                确定
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={resetOpen} onOpenChange={setResetOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>恢复默认推荐片单</DialogTitle>
            <DialogDescription>
              将恢复为仅包含「豆瓣电影 Top 250」的默认片单，确定继续？
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setResetOpen(false)}>
              取消
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={resetting}
              onClick={() => void handleReset()}
            >
              {resetting && <Spinner className="size-3.5" />}
              确认恢复
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
