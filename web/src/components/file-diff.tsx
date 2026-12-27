import { Badge } from '@/components/ui/badge'
import { Card } from '@/components/ui/card'

// Matches activity::FileDiff in crates/core.
export type FileDiff = {
  filename: string
  previousFilename: string | null
  status: string
  additions: number
  deletions: number
  patch: string | null
}

const STATUS_STYLE: Record<string, string> = {
  added: 'bg-emerald-400/15 text-emerald-300',
  removed: 'bg-red-400/15 text-red-300',
  renamed: 'bg-sky-400/15 text-sky-300',
}

/** The changes in each file, of a commit or a pull request. */
export function FileDiffs({ files }: { files: FileDiff[] }) {
  return (
    <div className="flex flex-col gap-4">
      {files.map((f) => (
        <File key={f.filename} file={f} />
      ))}
    </div>
  )
}

function File({ file }: { file: FileDiff }) {
  return (
    <Card className="gap-0 py-0">
      <details open>
        <summary className="flex cursor-pointer items-center gap-2 border-b bg-muted/50 px-4 py-2 text-sm">
          <Badge className={STATUS_STYLE[file.status] ?? 'bg-muted text-muted-foreground'}>
            {file.status}
          </Badge>
          <span className="font-mono break-all">
            {file.previousFilename && `${file.previousFilename} → `}
            {file.filename}
          </span>
          <span className="ml-auto shrink-0">
            <Stat add={file.additions} del={file.deletions} />
          </span>
        </summary>
        {file.patch ? (
          <pre className="overflow-x-auto py-1 font-mono text-xs leading-5">
            {file.patch.split('\n').map((line, i) => (
              <div key={i} className={`px-4 ${lineStyle(line)}`}>
                {line || ' '}
              </div>
            ))}
          </pre>
        ) : (
          <p className="px-4 py-3 text-sm text-muted-foreground">No diff shown (binary or too large).</p>
        )}
      </details>
    </Card>
  )
}

function lineStyle(line: string): string {
  if (line.startsWith('@@')) return 'bg-sky-500/10 text-sky-300'
  if (line.startsWith('+')) return 'bg-emerald-500/10 text-emerald-200'
  if (line.startsWith('-')) return 'bg-red-500/10 text-red-200'
  return 'text-muted-foreground'
}

/** `+12 −3` */
export function Stat({ add, del }: { add: number; del: number }) {
  return (
    <span className="font-mono text-xs">
      <span className="text-emerald-400">+{add}</span> <span className="text-red-400">−{del}</span>
    </span>
  )
}
