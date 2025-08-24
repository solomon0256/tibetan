// app/src/user/UserDropdown.tsx
import { ChevronDown, LogOut, User } from 'lucide-react';
import { useState } from 'react';
import { logout } from 'wasp/client/auth';
import { Link as WaspRouterLink } from 'wasp/client/router';
import { type User as UserEntity } from 'wasp/entities';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../components/ui/dropdown-menu';
import { userMenuItems } from './constants';

export function UserDropdown({ user }: { user: Partial<UserEntity> }) {
  const [open, setOpen] = useState(false);

  // 显示兜底：用户名 > 邮箱 > “Account”
  const displayName = user?.username || (user as any)?.email || 'Account';
  const isAdmin = Boolean((user as any)?.isAdmin);
  const isAuthed = Boolean((user as any)?.id || (user as any)?.email);

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <button className="flex items-center duration-300 ease-in-out text-foreground hover:text-primary transition-colors">
          <span className="hidden mr-2 text-right lg:block text-sm font-medium text-foreground">
            {displayName}
          </span>
          <User className="size-5" />
          <ChevronDown className="size-4" />
        </button>
      </DropdownMenuTrigger>

      <DropdownMenuContent>
        {userMenuItems.map((item) => {
          if (item.isAuthRequired && !isAuthed) return null;
          if (item.isAdminOnly && !isAdmin) return null;

          return (
            <DropdownMenuItem
              // ✅ 用稳定字段作为 key，避免访问不存在的 item.key
              key={`${item.name}-${item.to}`}
              asChild
            >
              <WaspRouterLink
                to={item.to}
                onClick={() => setOpen(false)}
                className="flex items-center gap-3.5 text-sm font-medium duration-300 ease-in-out hover:text-primary"
              >
                <item.icon size="1.1rem" />
                {item.name}
              </WaspRouterLink>
            </DropdownMenuItem>
          );
        })}

        <DropdownMenuItem
          key="logout"
          onClick={() => logout()}
          className="flex items-center gap-3.5 text-sm font-medium duration-300 ease-in-out hover:text-primary"
        >
          <LogOut size="1.1rem" />
          Log Out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
