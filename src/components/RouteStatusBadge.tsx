import type { RouteStatus } from '../types';
import { CircleCheckBig, CalendarCheck, Archive, FileEdit } from 'lucide-react';
import { Badge } from './ui/Badge';
import { routeStatusToBadge, type BadgeStatus } from './ui/statusColors';

export interface RouteStatusBadgeProps {
  status: RouteStatus;
  className?: string;
}

/**
 * Route status pill. Colours come from the shared STATUS_COLORS map
 * (src/components/ui/statusColors.ts): Live is red with a pulsing dot.
 */
export function RouteStatusBadge({ status, className = '' }: RouteStatusBadgeProps) {
  const badgeStatus = routeStatusToBadge(status);
  return (
    <Badge
      status={badgeStatus}
      icon={<StatusIcon status={badgeStatus} />}
      className={`route-status-badge ${className}`.trim()}
    />
  );
}

function StatusIcon({ status }: { status: BadgeStatus }) {
  switch (status) {
    case 'draft':
      return <FileEdit size={14} aria-hidden="true" />;
    case 'published':
      return <CalendarCheck size={14} aria-hidden="true" />;
    case 'done':
      return <CircleCheckBig size={14} aria-hidden="true" />;
    case 'archived':
      return <Archive size={14} aria-hidden="true" />;
    default:
      return null;
  }
}
