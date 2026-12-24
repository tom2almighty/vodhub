import { ArrowDown, ArrowUp, Pencil, Plus, RotateCcw, Save, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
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
import { resetAdminPlaylists, saveAdminPlaylists } from '@/lib/api';
import { queryClient, queryKeys } from '@/lib/query';
import type { PlaylistConfig, PlaylistGroup, PlaylistSourceType } from '@/lib/types';

const GROUP_LABELS: Record<PlaylistGroup, string> = {
  rank: '豆瓣榜单',
  director: '导演片单',
};

const SOURCE_TYPE_LABELS: Record<PlaylistSourceType, string> = {
  collection: '豆瓣官方榜单 (collection)',
  celebrity: '豆瓣影人作品 (celebrity)',
};

const EMPTY_FORM: PlaylistConfig = {
  id: '',
  name: '',
  group: 'director',
  sourceType: 'celebrity',
  targetId: '',
  roleFilter: '导演',
  description: '',
};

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
    setDialogOpen(true);
  };

  const openEdit = (idx: number) => {
    const target = items[idx];
    if (!target) return;
    setEditIndex(idx);
    setForm({ ...target });
    setDialogOpen(true);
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
      group: form.group,
      sourceType: form.sourceType,
      targetId,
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
          支持豆瓣官方榜单（如 <code className="text-xs">movie_top250</code>）和豆瓣影人作品（如{' '}
          <code className="text-xs">1054524</code> 诺兰）。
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
              <TableHead className="w-28">分组</TableHead>
              <TableHead className="w-36">来源类型</TableHead>
              <TableHead className="w-40">目标 ID</TableHead>
              <TableHead className="w-24">角色筛选</TableHead>
              <TableHead className="w-36 text-right">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="py-10 text-center text-sm text-muted-foreground">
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
                  <TableCell>
                    <Badge variant="secondary">{GROUP_LABELS[pl.group]}</Badge>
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
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{editIndex >= 0 ? '编辑片单' : '新增片单'}</DialogTitle>
            <DialogDescription>修改完成后点击页面右上角「保存片单」生效。</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleApplyForm} className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="pl-name">片单名称</Label>
              <Input
                id="pl-name"
                required
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="例如：昆汀·塔伦蒂诺"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>显示分组</Label>
                <Select
                  value={form.group}
                  onValueChange={(v) => {
                    if (v === 'rank' || v === 'director') setForm((f) => ({ ...f, group: v }));
                  }}
                >
                  <SelectTrigger>
                    <SelectValue>{GROUP_LABELS[form.group]}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="rank">豆瓣榜单</SelectItem>
                    <SelectItem value="director">导演片单</SelectItem>
                  </SelectContent>
                </Select>
              </div>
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
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="pl-target">目标 ID</Label>
              <Input
                id="pl-target"
                required
                value={form.targetId}
                onChange={(e) => setForm((f) => ({ ...f, targetId: e.target.value }))}
                placeholder={
                  form.sourceType === 'collection' ? '例如：movie_top250' : '例如：1054524'
                }
              />
            </div>

            {form.sourceType === 'celebrity' && (
              <div className="space-y-1.5">
                <Label htmlFor="pl-role">角色筛选（可选）</Label>
                <Input
                  id="pl-role"
                  value={form.roleFilter || ''}
                  onChange={(e) => setForm((f) => ({ ...f, roleFilter: e.target.value }))}
                  placeholder="留空不限制，例如：导演"
                />
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="pl-desc">简介（可选）</Label>
              <Input
                id="pl-desc"
                value={form.description || ''}
                onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                placeholder="展示在片单页面顶部"
              />
            </div>

            <DialogFooter className="mt-2">
              <Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>
                取消
              </Button>
              <Button type="submit">确定</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={resetOpen} onOpenChange={setResetOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>恢复默认推荐片单</DialogTitle>
            <DialogDescription>
              将用内置的 4 个豆瓣官方榜单和 7 个经典导演片单覆盖当前列表，确定继续？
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
