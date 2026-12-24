import React from 'react';
import styles from './Card.module.css';

export interface CardProps {
  variant?: 'default' | 'elevated' | 'outlined';
  title: string;
  loading?: boolean;
  children?: React.ReactNode;
}

export function Card({ variant = 'default', title, loading = false, children }: CardProps) {
  return (
    <section className={`${styles.card} ${styles[variant]}`} aria-busy={loading}>
      <h3 className={styles.title}>{title}</h3>
      {/* deliberate deviation: an inline style */}
      <div style={{ marginTop: 13 }}>{children}</div>
      <footer className="text-brand rounded-card">Acme</footer>
    </section>
  );
}
