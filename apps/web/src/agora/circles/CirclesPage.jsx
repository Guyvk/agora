/**
 * Agora: the Circles page of the 7BP Home (/groups/<7bp>/circles): every circle
 * you may see, your own first, circles inside circles under their parent. The
 * server decides who sees what (apps/backend/lib/agora/circles.js).
 */
import React, { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Navigate, useLocation, useParams } from 'react-router-dom'
import { CircleDot } from 'lucide-react'
import { Input } from '@/components/ui/input'
import Loading from '@/components/Loading'
import { useViewHeader } from 'contexts/ViewHeaderContext'
import CircleCard from './CircleCard'
import { circlesUrl, loadCircles } from './api'
import { buildTree } from './tree'

export const SEARCH_FROM = 9 // a search box when there are more than 8 circles

function Nodes ({ nodes, mainSlug, nested }) {
  return (
    <ul className={`list-none m-0 p-0 flex flex-col gap-3 ${nested ? 'mt-3 ml-3 sm:ml-6 pl-3 border-l-2 border-foreground/10' : ''}`}>
      {nodes.map(node => (
        <li key={node.circle.id}>
          <CircleCard circle={node.circle} mainSlug={mainSlug} />
          {node.children.length > 0 && <Nodes nodes={node.children} mainSlug={mainSlug} nested />}
        </li>
      ))}
    </ul>
  )
}

export default function CirclesPage () {
  const { t } = useTranslation()
  const { groupSlug } = useParams()
  const { pathname } = useLocation()
  const [data, setData] = useState(undefined)
  const [failed, setFailed] = useState(false)
  const [search, setSearch] = useState('')
  // Is Hylo's panel about one circle open over this page?
  const panelOpen = pathname.includes('/circles/group/')

  const { setHeaderDetails } = useViewHeader()
  useEffect(() => {
    if (panelOpen) return
    setHeaderDetails({ title: t('Circles'), icon: <CircleDot />, info: '', search: false })
  }, [setHeaderDetails, t, panelOpen])

  // Loaded again when the panel closes, so a new request or membership shows at once
  const asked = useRef(false)
  useEffect(() => {
    // Also loads once when the panel's own address is opened directly
    if (panelOpen && asked.current) return undefined
    asked.current = true
    let stopped = false
    setFailed(false)
    loadCircles()
      .then(result => { if (!stopped) setData(result) })
      .catch(err => {
        console.warn(err)
        if (!stopped) setFailed(true)
      })
    return () => { stopped = true }
  }, [panelOpen])

  if (data === undefined) {
    return failed
      ? <p className='p-4 text-foreground/70'>{t('The list of circles could not be loaded. Please try again later.')}</p>
      : <Loading />
  }
  if (data === null) {
    return <p className='p-4 text-foreground/70'>{t('Only members of the 7BP Home can see this page.')}</p>
  }
  // The page belongs to the 7BP Home; another circle's address leads there
  if (groupSlug && groupSlug !== data.slug) return <Navigate to={circlesUrl(data.slug)} replace />

  const nodes = buildTree(data.circles, search)
  return (
    <div data-testid='agora-circles-page' className='w-full max-w-[750px] mx-auto p-3 sm:p-4'>
      {data.circles.length >= SEARCH_FROM && (
        <Input
          type='search'
          value={search}
          onChange={e => setSearch(e.target.value)}
          placeholder={t('Search circles')}
          aria-label={t('Search circles')}
          className='mb-4'
        />
      )}
      {data.circles.length === 0
        ? <p className='text-foreground/70'>{t('There are no circles yet.')}</p>
        : nodes.length === 0
          ? <p className='text-foreground/70'>{t('No circles match your search.')}</p>
          : <Nodes nodes={nodes} mainSlug={data.slug} />}
    </div>
  )
}
