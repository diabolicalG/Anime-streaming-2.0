import type { ReactNode } from 'react';

interface SectionHeadProps {
  eyebrow?: string;
  title: string;
  titleClassName?: string;
  action?: ReactNode;
  children?: ReactNode;
}

export function SectionHead({
  eyebrow,
  title,
  titleClassName,
  action,
  children,
}: SectionHeadProps) {
  return (
    <div className="kuro-section-head">
      {eyebrow ? (
        <div className="kuro-eyebrow">{eyebrow}</div>
      ) : null}
      <h2 className={titleClassName}>{title}</h2>
      <div className="kuro-section-head-action">
        {action ?? children}
      </div>
    </div>
  );
}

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
