import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Crosshair, Maximize2, Minimize2, Search } from 'lucide-react'
import type { RecordingEntry, RunDetailArtifactRef } from '@vostride/agent-qa-schema'
import { ScreenshotViewer } from '@/components/screenshot-viewer'
import { Button } from '@/components/ui/button'
import { EVIDENCE_COPY } from '@/lib/evidence-state-view'
import { frameUsable, type PlayerSource, type Playhead, type TimelineModel, type UsableFrame } from '@/lib/playhead'
import { captionModel, mediaErrorView } from '@/lib/player-view'
import { routes } from '@/lib/routes'
import { useTranslation } from '@/i18n'
import { probeMediaError } from '@/lib/media-error-probe'
import { frameAnnotation } from '@/lib/frame-annotation'
import type { StepAnnotation } from '@/lib/api'
import type { MediaFacade } from '@/test/media-facade'
import type { SuiteClock } from '@/lib/suite-timeline'
import { ActionSentence } from './action-sentence'
import { EvidenceState } from './evidence-state'

type MediaError = Parameters<typeof mediaErrorView>[1]

export function PlayerFrame({ runId, frame, annotation, wholeStep = false, embedded }: {
  runId: string
  frame?: RunDetailArtifactRef
  annotation?: StepAnnotation
  wholeStep?: boolean
  embedded?: { magnifier: boolean; annotationsVisible: boolean; fullscreen: boolean; onAvailability?: (available: boolean) => void }
}) {
  useTranslation()
  const [error, setError] = useState<MediaError>()
  const [attempt, setAttempt] = useState(0)
  const request = useRef<AbortController | null>(null)
  const url = frame ? routes.runArtifact(runId, frame.sha) : undefined
  useEffect(() => () => request.current?.abort(), [url])
  if (error || (frame && !frameUsable(frame))) return (
    <div data-artifact-state='unavailable' className='p-3'>
      <EvidenceState kind='frame' {...mediaErrorView('frame', error ?? { blobAbsent: true })}
        onAction={() => { setError(undefined); setAttempt(value => value + 1) }} />
    </div>
  )
  if (!frameUsable(frame)) return (
    <div data-artifact-state='unavailable' className='p-3'>
      <EvidenceState kind='frame' state='not-captured' {...EVIDENCE_COPY.frame['not-captured'][wholeStep ? 'step' : 'sub-action']} />
    </div>
  )
  return (
    <div data-artifact-state='available' className='p-3'>
      <ScreenshotViewer key={attempt} src={url!} annotation={annotation} embedded={embedded} onUnavailable={() => {
        request.current?.abort()
        const controller = new AbortController()
        request.current = controller
        void probeMediaError(url!, controller.signal).then(result => {
          if (!controller.signal.aborted) setError(result)
        })
      }} />
    </div>
  )
}

export interface PlayerProps {
  model: TimelineModel
  playhead: Playhead | null
  source: PlayerSource
  recording?: RecordingEntry
  frame?: UsableFrame
  runId: string
  onSourceChange: (source: PlayerSource) => void
  onPlayheadChange: (playhead: Playhead) => void
  seekFraction?: number
  seekRevision?: number
  onProgress?: (testIndex: number, seconds: number) => void
  onPlayheadObserved?: (playhead: Playhead) => void
  onRecordingEnded?: () => void
  autoPlay?: boolean
  media?: MediaFacade
  timeline?: ReactNode
  clock?: SuiteClock
  isTimelineKeyIgnored?: (event: KeyboardEvent) => boolean
}

function PlayerFooter({ timeline, caption, controls, note, readout }: {
  timeline?: ReactNode
  caption: ReactNode
  controls: ReactNode
  note?: ReactNode
  readout?: ReactNode
}) {
  return <div data-player-footer className='pb-2'>
    <div data-player-timeline-row className='flex min-w-0 items-start pr-3'>{timeline}{readout}</div>
    <div data-player-actions className='flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 px-3'>
      {caption}
      <div data-player-controls className='ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2'>{controls}</div>
    </div>
    {note && <p className='px-3 pt-1 text-xs text-muted-foreground'>{note}</p>}
  </div>
}

export function Player(props: PlayerProps) {
  const { t } = useTranslation()
  const [magnifier, setMagnifier] = useState(false)
  const [annotationsVisible, setAnnotationsVisible] = useState(true)
  const [fullscreen, setFullscreen] = useState(false)
  const [mediaAvailable, setMediaAvailable] = useState(false)
  const section = useRef<HTMLElement>(null)
  const fullscreenButton = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!fullscreen) return
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    fullscreenButton.current?.focus()
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setFullscreen(false) }
      if (event.key === 'Tab') {
        const controls = [...section.current!.querySelectorAll<HTMLElement>('button:not(:disabled), [tabindex="0"]')]
        const first = controls[0], last = controls.at(-1)
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
      }
    }
    window.addEventListener('keydown', keydown, true)
    return () => {
      document.body.style.overflow = previousOverflow
      window.removeEventListener('keydown', keydown, true)
      fullscreenButton.current?.focus()
    }
  }, [fullscreen])
  const { model, playhead, frame, runId } = props
  const marker = model.markers.find(candidate => candidate.testIndex === playhead?.testIndex
    && candidate.stepIndex === playhead.stepIndex && candidate.subActionIndex === playhead.subActionIndex)
  const selectedFrame = frame?.ref ?? marker?.ref
  useEffect(() => { setMediaAvailable(false) }, [runId, model.testIndex, selectedFrame?.sha])
  // A parent-step fallback can show an earlier action. Its geometry must follow its bytes.
  const frameOwner = frame ? model.markers.find(candidate => candidate.testIndex === playhead?.testIndex
    && candidate.stepIndex === playhead.stepIndex && candidate.subActionIndex === frame.index
    && candidate.ref?.sha === frame.ref.sha) : marker
  const caption = marker ? captionModel(marker, frame) : undefined
  const available = mediaAvailable && frameUsable(selectedFrame)
  const hasAnnotations = !!frameAnnotation(frameOwner?.subAction)
  const annotationTitle = annotationsVisible ? t('player.hideAnnotations') : t('player.showAnnotations')
  const toolbar = <div data-player-preview-toolbar className='absolute bottom-2 right-5 z-20 flex flex-col rounded-md border bg-background/90 p-0.5 text-muted-foreground shadow-sm'>
    <Button size='icon-sm' variant='ghost' className={`h-7 w-7${magnifier ? ' bg-primary/15 text-primary ring-1 ring-inset ring-primary/40' : ''}`} aria-label={magnifier ? t('player.disableMagnifier') : t('player.enableMagnifier')} aria-pressed={magnifier}
      disabled={!available} onClick={() => setMagnifier(value => !value)}><Search className='h-3.5 w-3.5' /></Button>
    <span title={annotationTitle} tabIndex={!hasAnnotations ? 0 : undefined} aria-label={!hasAnnotations ? annotationTitle : undefined}>
      <Button size='icon-sm' variant='ghost' className='h-7 w-7' aria-label={annotationsVisible ? t('player.hideAnnotations') : t('player.showAnnotations')} aria-pressed={annotationsVisible}
        disabled={!available || !hasAnnotations} onClick={() => setAnnotationsVisible(value => !value)}><Crosshair className='h-3.5 w-3.5' /></Button>
    </span>
    <Button ref={fullscreenButton} size='icon-sm' variant='ghost' className='h-7 w-7' aria-label={fullscreen ? t('player.exitFullscreen') : t('player.enterFullscreen')} disabled={!available && !fullscreen}
      onClick={() => setFullscreen(value => !value)}>{fullscreen ? <Minimize2 className='h-3.5 w-3.5' /> : <Maximize2 className='h-3.5 w-3.5' />}</Button>
  </div>
  const view = { magnifier, annotationsVisible, fullscreen, onAvailability: setMediaAvailable }
  const title = marker && caption && <div data-player-caption data-frame-source-sub-action={caption.frameSourceSubAction}
        className='min-w-0 flex-1 basis-40 text-sm font-medium [overflow-wrap:anywhere] [&_[data-action-family]]:text-sm [&_[data-action-family]]:font-medium'>
        <ActionSentence sub={marker.subAction} wrap='free' />
        {caption.substitution && <p className='text-xs text-muted-foreground'>{caption.substitution}</p>}
      </div>
  return (
    <section ref={section} data-player data-player-source='frames' role={fullscreen ? 'dialog' : undefined}
      aria-modal={fullscreen ? true : undefined} aria-label={fullscreen ? t('player.fullscreenDialog') : undefined}
      className={fullscreen ? 'fixed inset-0 z-50 overflow-auto bg-background p-4' : undefined}>
      <div data-player-preview className='relative [&>[data-artifact-state]]:pb-0'>
        <PlayerFrame key={`${runId}:${selectedFrame?.sha ?? 'none'}:${playhead?.stepIndex}:${playhead?.subActionIndex}`}
          runId={runId} frame={selectedFrame} annotation={frameAnnotation(frameOwner?.subAction)} wholeStep={!marker} embedded={view} />
        {toolbar}
      </div>
      <PlayerFooter timeline={props.timeline} caption={title} controls={null} />
    </section>
  )
}
