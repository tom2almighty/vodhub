import { useSearchParams } from 'react-router-dom';
import { AdminPlaylistsTab } from '@/components/admin/AdminPlaylistsTab';
import { AdminSettingsTab } from '@/components/admin/AdminSettingsTab';
import { AdminSourcesTab } from '@/components/admin/AdminSourcesTab';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

type AdminTab = 'sources' | 'settings' | 'playlists';

const VALID_TABS = new Set<AdminTab>(['sources', 'settings', 'playlists']);

export default function AdminPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const rawTab = searchParams.get('tab') as AdminTab | null;
  const activeTab: AdminTab = rawTab && VALID_TABS.has(rawTab) ? rawTab : 'sources';

  return (
    <div className="app-page space-y-5">
      <div>
        <h1 className="text-xl font-semibold tracking-tight md:text-2xl">管理后台</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          统一管理全站视频源、运行参数与推荐片单配置。
        </p>
      </div>

      <Tabs
        value={activeTab}
        onValueChange={(v) => {
          if (typeof v === 'string' && VALID_TABS.has(v as AdminTab)) {
            setSearchParams({ tab: v }, { replace: true });
          }
        }}
        className="space-y-4"
      >
        <TabsList>
          <TabsTrigger value="sources">视频源管理</TabsTrigger>
          <TabsTrigger value="settings">系统设置</TabsTrigger>
          <TabsTrigger value="playlists">推荐片单</TabsTrigger>
        </TabsList>

        <TabsContent value="sources">
          <AdminSourcesTab />
        </TabsContent>

        <TabsContent value="settings">
          <AdminSettingsTab />
        </TabsContent>

        <TabsContent value="playlists">
          <AdminPlaylistsTab />
        </TabsContent>
      </Tabs>
    </div>
  );
}
