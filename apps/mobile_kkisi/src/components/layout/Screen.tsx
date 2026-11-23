import type { CSSProperties, ReactNode } from 'react';
import { BottomNavigation } from '../navigation/BottomNavigation';

export function Screen({ name, nav = false, footerSpace, bottomAction, className = '', children }: {
  name: string; nav?: boolean; footerSpace?: number; bottomAction?: ReactNode; className?: string; children: ReactNode;
}) {
  const style = footerSpace ? ({ ['--footer-space' as string]: `${footerSpace}px` } as CSSProperties) : undefined;
  const dock = nav && bottomAction;
  return (
    <div className={`app${nav && !dock ? ' has-nav' : ''}${footerSpace ? ' has-footer' : ''}${className ? ` ${className}` : ''}`} data-screen={name} style={style}>
      {children}
      {dock ? (
        <div className="nav-action-dock">
          <div className="nav-action">{bottomAction}</div>
          <BottomNavigation />
        </div>
      ) : nav ? <BottomNavigation /> : null}
    </div>
  );
}
