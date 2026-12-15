import type { ReactNode } from 'react';

interface PageContainerProps {
  children: ReactNode;
  className?: string;
}

export function PageContainer({ children, className }: PageContainerProps) {
  return (
    <div className={`kuro-page-container ${className ?? ''}`}>
      {children}
    </div>
  );
}
