// What stands where a page of the original will be, while it loads or when it cannot be loaded. In a thumbnail the
// words would not fit: it stays a plain field, and says only that something went wrong.
export function PagePlaceholder({ failed, width, height }: { failed: boolean; width: number; height: number }) {
  const small = width < 160 || height < 60;
  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'var(--mx-paper)',
        color: failed ? 'var(--sk-danger)' : 'var(--sk-ink3)',
        fontSize: small ? 'var(--sk-font-mini)' : 'var(--sk-font-caption)',
        textAlign: 'center',
        padding: small ? 0 : 12,
      }}
    >
      {failed ? (small ? '加载失败' : '原文加载失败，请确认文件仍在本机') : small ? null : '正在加载原文…'}
    </div>
  );
}
