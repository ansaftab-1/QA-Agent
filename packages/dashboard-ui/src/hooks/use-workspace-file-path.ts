import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import {
  buildDefaultWorkspacePath,
  extractDefaultDirectoryFromPatterns,
  resolveWorkspaceFilePath,
} from '@/lib/filename-validation'

export interface UseWorkspaceFilePathOptions {
  isCreateMode: boolean
  patterns: readonly string[] | undefined
  displayName: string | undefined
  extension?: '.yaml' | '.suite.yaml'
}

export interface UseWorkspaceFilePathResult {
  filename: string
  resolvedPath: string
  defaultDirectory: string
  setFilename: (next: string) => void
}

export function useWorkspaceFilePath({
  isCreateMode,
  patterns,
  displayName,
  extension = '.yaml',
}: UseWorkspaceFilePathOptions): UseWorkspaceFilePathResult {
  const [filename, setFilenameState] = useState('')
  const isManuallyEditedRef = useRef(false)

  const setFilename = useCallback((next: string) => {
    isManuallyEditedRef.current = true
    setFilenameState(next)
  }, [])

  useEffect(() => {
    if (!isCreateMode || isManuallyEditedRef.current || patterns === undefined) return
    setFilenameState(buildDefaultWorkspacePath(patterns, displayName, extension))
  }, [isCreateMode, patterns, displayName, extension])

  const defaultDirectory = useMemo(
    () => extractDefaultDirectoryFromPatterns(patterns),
    [patterns],
  )

  const resolvedPath = useMemo(
    () => resolveWorkspaceFilePath(filename, patterns),
    [filename, patterns],
  )

  return { filename, resolvedPath, defaultDirectory, setFilename }
}
