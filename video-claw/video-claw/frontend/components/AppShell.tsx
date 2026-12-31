'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Boxes,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Flame,
  Hexagon,
  History,
  Home,
  Images,
  Lightbulb,
  Moon,
  Megaphone,
  Mic,
  Repeat2,
  Settings,
  Sparkles,
  Sun,
  UserRound,
} from 'lucide-react';
import clsx from 'clsx';
import { useEffect, useState, type CSSProperties, type MouseEvent } from 'react';
import ToastHost from '@/components/ToastHost';
import TaskStatusBadge from '@/components/TaskStatusBadge';
import LicenseGate from '@/components/LicenseGate';

const PRIMARY_NAV_ITEMS = [
  { href: '/', label: '自由创作', hint: '从一句创意到成片。输入你的想法，AI 将带你完成剧本、角色、分镜、视频与后期的全流程创作。', icon: Home },
  { href: '/sandbox', label: '临时工作台', hint: '独立调用各种 AI 工具', icon: Hexagon },
];

const PIPELINE_NAV_ITEMS = [
  { href: '/pipelines/image-text', label: '图文创作', hint: '输入主题，生成图片与文案一体的多图图文作品，可编辑大纲并逐页重生成', icon: Images },
  { href: '/pipelines/standard', label: '文艺短视频', hint: '输入创作灵感或完整文案，生成图片拼接或动态视频短片', icon: Clapperboard },
  { href: '/pipelines/action-transfer', label: '动作迁移', hint: '用参考图片和动作视频生成角色动作迁移结果', icon: Repeat2 },
  { href: '/pipelines/digital-human', label: '数字人口播', hint: '基于人物图片和文案生成数字人口播视频', icon: UserRound },
  { href: '/pipelines/short-drama', label: '微短剧带货', hint: '输入产品或店铺，自定义时长生成微短剧剧情带货视频', icon: Flame },
  { href: '/pipelines/product-promo', label: '产品宣传片', hint: '选视觉模板与节奏表，AI 渲染动效并自动配乐', icon: Megaphone },
  { href: '/pipelines/talk-explainer', label: '口播讲解', hint: '输入讲解主题或口播稿，AI 生成分镜、配音与字幕并合成口播视频', icon: Mic },
  { href: '/pipelines/vibe', label: 'Vibe知识大赏', hint: '一句话选题，逐步确认选题、方案、口播稿、分镜与成片，产出知识短片', icon: Lightbulb },
];

const SECONDARY_NAV_ITEMS = [
  { href: '/assets', label: '我的资产', hint: '管理人物、物品、场景等素材，支持上传与从项目产出添加，可在创作中引用', icon: Boxes },
  { href: '/history', label: '历史任务', hint: '查看全部任务，按状态与项目分类，可随时取消', icon: History },
  { href: '/prompts', label: '视频提示词', hint: '浏览按题材、类型与视觉风格分类的精品视频提示词，一键复制使用', icon: Sparkles },
];

type NavItem = (typeof PRIMARY_NAV_ITEMS)[number];

const SETTINGS_ITEM = { href: '/settings', label: '修改配置', hint: '修改后端配置并保存到配置文件', icon: Settings };

function MenuHint({ label, hint }: { label: string; hint: string }) {
  return (
    <span className="pointer-events-none absolute left-full top-1/2 z-50 ml-3 hidden w-max max-w-[236px] -translate-y-1/2 md:block">
      <span className="glass-tooltip block translate-x-1 rounded-xl px-3 py-2 opacity-0 transition-all duration-200 group-hover:translate-x-0 group-hover:opacity-100">
        <span className="block text-[12px] font-semibold text-white">{label}</span>
        <span className="mt-0.5 block text-[11px] leading-relaxed text-white/55">{hint}</span>
      </span>
    </span>
  );
}

type NavHintState = { label: string; hint: string; left: number; top: number };

function NavHintOverlay({ hint }: { hint: NavHintState }) {
  return (
    <span
      className="pointer-events-none fixed z-[95] hidden w-max max-w-[236px] -translate-y-1/2 md:block"
      style={{ left: hint.left, top: hint.top }}
    >
      <span className="glass-tooltip block rounded-xl px-3 py-2">
        <span className="block text-[12px] font-semibold text-white">{hint.label}</span>
        <span className="mt-0.5 block text-[11px] leading-relaxed text-white/55">{hint.hint}</span>
      </span>
    </span>
  );
}

const SIDEBAR_OPEN_KEY = 'video-claw.sidebar-open';

function loadSidebarOpen(): boolean {
  if (typeof window === 'undefined') return true;
  return window.localStorage.getItem(SIDEBAR_OPEN_KEY) !== 'false';
}

function saveSidebarOpen(open: boolean) {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(SIDEBAR_OPEN_KEY, open ? 'true' : 'false');
}

export default function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(true);
  const [isMobile, setIsMobile] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [navHint, setNavHint] = useState<NavHintState | null>(null);

  useEffect(() => {
    setOpen(loadSidebarOpen());
  }, []);

  useEffect(() => {
    const stored = window.localStorage.getItem('video-claw.theme');
    const initial = stored === 'light' ? 'light' : 'dark';
    setTheme(initial);
    document.documentElement.setAttribute('data-theme', initial);
    document.body.setAttribute('data-theme', initial);
  }, []);

  const toggleTheme = () => {
    const next = theme === 'light' ? 'dark' : 'light';
    setTheme(next);
    document.documentElement.setAttribute('data-theme', next);
    document.body.setAttribute('data-theme', next);
    window.localStorage.setItem('video-claw.theme', next);
  };

  useEffect(() => {
    const query = window.matchMedia('(max-width: 1023px)');
    const apply = () => setIsMobile(query.matches);
    apply();
    query.addEventListener('change', apply);
    return () => query.removeEventListener('change', apply);
  }, []);

  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  const setSidebarOpen = (nextOpen: boolean) => {
    setOpen(nextOpen);
    saveSidebarOpen(nextOpen);
  };

  const expanded = isMobile ? mobileOpen : open;
  const sidebarWidth = isMobile ? '0px' : open ? '284px' : '108px';

  const hintHandlers = (label: string, hint: string) => ({
    onMouseEnter: (e: MouseEvent<HTMLElement>) => {
      const rect = e.currentTarget.getBoundingClientRect();
      setNavHint({ label, hint, left: rect.right + 12, top: rect.top + rect.height / 2 });
    },
    onMouseLeave: () => setNavHint(null),
  });

  const renderNavItem = (item: NavItem, index: number) => {
    const Icon = item.icon;
    const active = item.href === '/' ? pathname === '/' : pathname.startsWith(item.href);
    return (
      <Link
        key={item.href}
        href={item.href}
        onClick={() => setMobileOpen(false)}
        {...hintHandlers(item.label, item.hint)}
        style={{ '--stagger-delay': `${index * 36}ms` } as CSSProperties}
        className={clsx(
          'group relative flex items-center rounded-2xl text-[13px] font-medium transition-all duration-200 nav-in',
          expanded ? 'gap-3 px-3 py-2.5' : 'justify-center py-2.5',
          active
            ? 'bg-[linear-gradient(120deg,rgba(255,45,85,0.24),rgba(255,138,61,0.1))] text-white shadow-[0_12px_30px_-18px_rgba(255,45,85,0.95)] ring-1 ring-inset ring-[rgba(255,45,85,0.35)]'
            : 'text-white/45 hover:bg-white/[0.06] hover:text-white'
        )}
      >
        {active && (
          <span className="absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-full bg-[#ff2d55] shadow-[0_0_12px_rgba(255,45,85,0.95)]" />
        )}
        <Icon
          className={clsx(
            'h-[18px] w-[18px] shrink-0 transition-transform duration-300 group-hover:scale-110 group-active:scale-95',
            active && 'text-[#ff7d90]'
          )}
        />
        {expanded && <span className="truncate">{item.label}</span>}
      </Link>
    );
  };

  return (
    <div
      data-theme={theme}
      className="relative min-h-screen text-white"
      style={{ '--app-sidebar-width': sidebarWidth } as CSSProperties}
    >
      <div className="app-aurora" aria-hidden>
        <div className="grid-plane" />
      </div>

      {isMobile && mobileOpen && (
        <button
          type="button"
          aria-label="关闭菜单"
          onClick={() => setMobileOpen(false)}
          className="fixed inset-0 z-30 bg-black/60 backdrop-blur-sm lg:hidden"
        />
      )}

      <aside
        className={clsx(
          'glass-bar fixed bottom-3 left-3 top-3 z-40 flex flex-col overflow-visible rounded-[28px]',
          'transition-[width,transform,opacity] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]',
          isMobile
            ? clsx('w-[268px]', mobileOpen ? 'translate-x-0 opacity-100' : 'pointer-events-none -translate-x-[110%] opacity-0')
            : open
              ? 'w-[260px]'
              : 'w-[80px]'
        )}
      >
        <div className={clsx('flex items-center gap-3 px-4 pb-3 pt-4', !expanded && 'justify-center px-2')}>
          <div className="brand-logo-wrap h-10 w-10 shrink-0">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo-256.png" alt="黑虎AI创作台" className="brand-logo h-full w-full object-contain" />
          </div>
          {expanded && (
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px] font-semibold tracking-wide text-white">黑虎AI</div>
              <div className="truncate text-[11px] font-medium tracking-[0.06em] text-white/35">
                创作台
              </div>
            </div>
          )}
          {expanded && !isMobile && (
            <button
              type="button"
              onClick={() => setSidebarOpen(false)}
              title="收起菜单"
              className="flex h-8 w-8 items-center justify-center rounded-xl text-white/40 transition hover:bg-white/[0.07] hover:text-white"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
          )}
          {expanded && isMobile && (
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              title="关闭菜单"
              className="ml-auto flex h-8 w-8 items-center justify-center rounded-xl text-white/40 transition hover:bg-white/[0.07] hover:text-white"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
          )}
        </div>

        <nav className={clsx('mt-2 flex min-h-0 flex-1 flex-col overflow-y-auto', expanded ? 'px-3' : 'px-2')}>
          <div className="space-y-1">{PRIMARY_NAV_ITEMS.map(renderNavItem)}</div>

          <div className={clsx('border-t border-dashed border-white/[0.12]', expanded ? 'mt-6 pt-4' : 'mt-4 pt-3')}>
            {expanded && (
              <div className="mb-2 flex items-center gap-2 px-1">
                <span className="h-1.5 w-1.5 rounded-full bg-[#ff2d55] shadow-[0_0_8px_rgba(255,45,85,0.9)]" />
                <span className="text-[11px] font-semibold tracking-[0.14em] text-[#ff8a9a]">
                  创作智能体
                </span>
                <span className="h-px flex-1 bg-gradient-to-r from-[rgba(255,45,85,0.35)] to-transparent" />
              </div>
            )}
            <div className={clsx('space-y-1', expanded && 'ml-1.5 border-l border-[rgba(255,45,85,0.22)] pl-2.5')}>
              {PIPELINE_NAV_ITEMS.map(renderNavItem)}
            </div>
          </div>

          <div className="mt-auto">
            <div className={clsx(expanded ? 'px-1 pb-2 pt-2' : 'px-1 pb-1 pt-2')}>
              <TaskStatusBadge expanded={expanded} />
            </div>
            <div className={clsx('border-t border-dashed border-white/[0.12]', expanded ? 'mt-2 pb-1 pt-4' : 'mt-1 pt-3')}>
              {SECONDARY_NAV_ITEMS.map(renderNavItem)}
            </div>
          </div>
        </nav>

        <div className={clsx('relative border-t border-white/[0.07]', expanded ? 'p-3' : 'p-2')}>
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === 'light' ? '切换到深色模式' : '切换到浅色模式'}
            className={clsx(
              'group relative flex w-full items-center rounded-2xl text-[13px] font-medium text-white/45 transition-all duration-200 hover:bg-white/[0.06] hover:text-white',
              expanded ? 'gap-3 px-3 py-2.5' : 'justify-center py-2.5'
            )}
          >
            {theme === 'light' ? (
              <Moon key="light" className="theme-swap h-[18px] w-[18px] shrink-0" />
            ) : (
              <Sun key="dark" className="theme-swap h-[18px] w-[18px] shrink-0" />
            )}
            {expanded && <span className="truncate">{theme === 'light' ? '深色模式' : '浅色模式'}</span>}
            <MenuHint
              label={theme === 'light' ? '深色模式' : '浅色模式'}
              hint={theme === 'light' ? '切换回暗色调界面' : '切换为亮色调界面'}
            />
          </button>
          <button
            type="button"
            onClick={() => {
              setMobileOpen(false);
              router.push(SETTINGS_ITEM.href);
            }}
            className={clsx(
              'group relative flex w-full items-center rounded-2xl text-[13px] font-medium transition-all duration-200',
              expanded ? 'gap-3 px-3 py-2.5' : 'justify-center py-2.5',
              pathname.startsWith(SETTINGS_ITEM.href)
                ? 'bg-[rgba(255,45,85,0.14)] text-[#ff9dab] ring-1 ring-inset ring-[rgba(255,45,85,0.3)]'
                : 'text-white/45 hover:bg-white/[0.06] hover:text-white'
            )}
          >
            <Settings className="h-[18px] w-[18px] shrink-0" />
            {expanded && <span className="truncate">{SETTINGS_ITEM.label}</span>}
            <MenuHint label={SETTINGS_ITEM.label} hint={SETTINGS_ITEM.hint} />
          </button>
        </div>
      </aside>

      {!isMobile && !open && (
        <button
          type="button"
          onClick={() => setSidebarOpen(true)}
          title="展开菜单"
          className="glass-menu fixed left-[92px] top-[calc(50%-14px)] z-50 flex h-7 w-7 items-center justify-center rounded-full text-white/55 transition hover:text-white"
        >
          <ChevronRight className="h-3.5 w-3.5" />
        </button>
      )}

      {isMobile && !mobileOpen && (
        <button
          type="button"
          onClick={() => setMobileOpen(true)}
          aria-label="打开菜单"
          className="glass-bar fixed bottom-4 left-4 z-50 flex h-12 w-12 items-center justify-center rounded-2xl"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo-256.png" alt="菜单" className="brand-logo h-8 w-8 object-contain" />
        </button>
      )}

      <main
        className="relative z-10 min-h-screen min-w-0 overflow-x-hidden transition-[margin] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
        style={{ marginLeft: sidebarWidth }}
      >
        {children}
      </main>
      <LicenseGate />
      {navHint && <NavHintOverlay hint={navHint} />}
      <ToastHost />
    </div>
  );
}
