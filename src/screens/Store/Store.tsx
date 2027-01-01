import { useContext, useEffect, useRef, useState } from 'react'
import { Capacitor } from '@capacitor/core'
import { useLocation, useNavigate } from 'react-router'
import StoreProductIcon from '../../components/StoreProductModal/StoreProductIcon'
import StoreProductModal from '../../components/StoreProductModal/StoreProductModal'
import '../../vip/marketplaceVipButton.css'
import GameBackButton from '../../components/ui/GameBackButton/GameBackButton'
import GameButton from '../../components/GameButton/GameButton'
import { useTranslate } from '../../i18n'
import SurvivalRunsProduct from './SurvivalRunsProduct'
import { useAppDispatch, useAppSelector } from '../../store/hooks'
import {
  matchReadyChallengeAttempt,
  selectPendingChallenge,
  type ChallengeAttemptReference,
} from '../../store/challengeSlice'
import {
  purchaseEyeoleanStoreProduct,
  selectCurrentProfile,
  selectEyeoleanBalance,
  selectEyeoleanInventory,
  getEyeoleanPowerSeasonProgress,
} from '../../store/profilesSlice'
import { initializeVip, purchaseStoreItem, restoreVip, selectVip } from '../../store/vipSlice'
import { requestCinematicPack } from '../../cinematic/media/cinematicPackDownloads'
import { setGameUX } from '../../store/settingsSlice'
import {
  EXPANSION_PRODUCT_KEYS,
  GAME_MODE_PRODUCT_KEYS,
  STANDALONE_PRODUCT_KEYS,
  UTILITY_PRODUCT_KEYS,
  getStoreProductDefinition,
  type StoreProductKey,
} from '../../vip/vipConfig'
import {
  EYEOLEAN_STORE_PRODUCT_KEYS,
  getEyeoleanStoreProduct,
  getEyeoleanStorePurchasePrice,
  type EyeoleanStoreProductKey,
} from '../../economy/storeCatalog'
import { getEyeoleanPowerModeResolution } from '../../economy/eyeoleanPowerRules'
import {
  hasEffectiveStoreEntitlement,
  isEffectiveVipActive,
  TEMPORARY_STORE_UNLOCKS_ENABLED,
} from '../../vip/effectiveEntitlements'
import { resolveVipUpgradeOffer } from '../../vip/vipUpgrade'
import { LOCAL_WEB_STORE_SANDBOX } from '../../config/localWebStoreSandbox'
import { resetLocalWebStoreEntitlements } from '../../vip/vipStorage'
import { resetLocalWebSurvivalRuns } from '../../vip/survivalRunStorage'
import { trackProductEvent } from '../../services/liveOps/productTelemetry'
import { classifyPurchaseFailure } from '../../vip/purchaseFailureReason'
import { RealityModePreviewContext } from '../../vip/realityModePreviewContext'
import './Store.css'
import './StoreProductList.css'

function CheckIcon() {
  return (
    <span className="vip-store__check" aria-hidden="true">
      +
    </span>
  )
}

const STORE_SHELVES = [
  { id: 'all-access', label: 'VIP' },
  { id: 'game-modes', label: 'Game Modes' },
  { id: 'season-expansions', label: 'Expansion' },
  { id: 'extras', label: 'Extras' },
  { id: 'powers', label: 'Powers' },
] as const

type StoreShelfId = (typeof STORE_SHELVES)[number]['id']

function isStoreShelfId(value: unknown): value is StoreShelfId {
  return STORE_SHELVES.some((shelf) => shelf.id === value)
}

const VIP_BENEFIT_HIGHLIGHTS: Record<string, string> = {
  'Public Mode controls': 'Put the viewers in the game.',
  'Surveyeval Mode': 'Outlast every replacement.',
  'Reality Mode': 'Turn the social game all the way up.',
  "Cupid's Arrow expansion": 'Shared fates. Doubled consequences.',
  'Vox Populi expansion': 'The audience gets the final say.',
  'Premium Challenges remasters': 'Two fan-favourite rescues, rebuilt.',
  'No automatic ads': 'Keep the broadcast moving without forced commercial breaks.',
}

export default function Store() {
  const t = useTranslate()
  const realityPreview = useContext(RealityModePreviewContext)
  const navigate = useNavigate()
  const location = useLocation()
  const dispatch = useAppDispatch()
  const storeState = useAppSelector(selectVip)
  const currentProfile = useAppSelector(selectCurrentProfile)
  const game = useAppSelector((state) => state.game)
  const pendingChallenge = useAppSelector(selectPendingChallenge)
  const eyeoleanBalance = useAppSelector(selectEyeoleanBalance)
  const eyeoleanInventory = useAppSelector(selectEyeoleanInventory)
  const locationState = location.state as {
    returnTo?: unknown
    shelf?: unknown
    competitionReturn?: ChallengeAttemptReference
  } | null
  const requestedShelf = locationState?.shelf
  const [notice, setNotice] = useState<string | null>(null)
  const [eyeoleanNotice, setEyeoleanNotice] = useState<string | null>(null)
  const [eyeoleanError, setEyeoleanError] = useState<string | null>(null)
  const [modalError, setModalError] = useState<string | null>(null)
  const [selectedProductKey, setSelectedProductKey] = useState<StoreProductKey | null>(() =>
    new URLSearchParams(location.search).get('product') === 'vip' ? 'vip' : null
  )
  const [activeShelf, setActiveShelf] = useState<StoreShelfId>(
    isStoreShelfId(requestedShelf) ? requestedShelf : 'all-access'
  )
  const purchaseLockRef = useRef(false)
  const returnedToCompetitionRef = useRef(false)
  const busy =
    storeState.status === 'loading' ||
    storeState.status === 'purchasing' ||
    storeState.status === 'restoring'
  const vipProduct = storeState.products.vip
  const vipDefinition = getStoreProductDefinition('vip')
  const effectiveVipActive = isEffectiveVipActive(storeState)
  const vipUpgradeOffer =
    !effectiveVipActive && !TEMPORARY_STORE_UNLOCKS_ENABLED
      ? resolveVipUpgradeOffer(storeState.entitlements)
      : null
  const developerAccess = TEMPORARY_STORE_UNLOCKS_ENABLED
  const canReconnect = Capacitor.isNativePlatform() && !developerAccess
  const vipPriceLabel = developerAccess
    ? 'Developer access'
    : effectiveVipActive
      ? 'Owned'
      : vipProduct?.price ||
        (storeState.billingAvailable ? 'Product unavailable' : 'Available on iOS and Android')
  const returnTo = locationState?.returnTo
  const hasReturnDestination = typeof returnTo === 'string' && returnTo.startsWith('/')
  const competitionReturn = locationState?.competitionReturn
  const canReturnToCompetition =
    competitionReturn != null &&
    matchReadyChallengeAttempt(pendingChallenge, competitionReturn, game) &&
    pendingChallenge.premiumOffer?.attempt === competitionReturn.number &&
    pendingChallenge.premiumOffer.decision === 'marketplace'
  const ownsPremiumChallenge = hasEffectiveStoreEntitlement(storeState, 'premiumChallenges')

  function goBack() {
    if (competitionReturn) {
      if (returnedToCompetitionRef.current) return
      returnedToCompetitionRef.current = true
      navigate(-1)
      return
    }
    if (hasReturnDestination) {
      navigate(returnTo, { replace: true })
      return
    }
    navigate(-1)
  }

  useEffect(() => {
    if (storeState.status === 'idle') void dispatch(initializeVip())
  }, [dispatch, storeState.status])

  useEffect(() => {
    if (!canReturnToCompetition || !ownsPremiumChallenge || returnedToCompetitionRef.current) return
    returnedToCompetitionRef.current = true
    navigate(-1)
  }, [canReturnToCompetition, navigate, ownsPremiumChallenge])

  function ownsProduct(productKey: StoreProductKey): boolean {
    return productKey === 'vip'
      ? effectiveVipActive
      : hasEffectiveStoreEntitlement(storeState, productKey)
  }

  function selectProduct(productKey: StoreProductKey) {
    setNotice(null)
    setModalError(null)
    setSelectedProductKey(productKey)
    trackProductEvent('store_product_selected', { product_key: productKey }, currentProfile?.id)
  }

  function closeProduct() {
    setSelectedProductKey(null)
    const params = new URLSearchParams(location.search)
    if (params.get('product') !== 'vip') return
    params.delete('product')
    navigate({ search: params.toString() }, { replace: true, state: location.state })
  }

  async function resetTestPurchases() {
    if (
      !LOCAL_WEB_STORE_SANDBOX ||
      busy ||
      purchaseLockRef.current ||
      !window.confirm('Reset VIP, add-ons and Survival credits in this test store?')
    )
      return
    purchaseLockRef.current = true
    try {
      await resetLocalWebSurvivalRuns()
      resetLocalWebStoreEntitlements()
      await dispatch(initializeVip()).unwrap()
      setNotice('Test purchases reset.')
    } catch (error) {
      setNotice(typeof error === 'string' ? error : 'Test purchases could not be reset.')
    } finally {
      purchaseLockRef.current = false
    }
  }

  async function handlePurchase(productKey: StoreProductKey) {
    if (purchaseLockRef.current || busy || ownsProduct(productKey)) return
    purchaseLockRef.current = true
    setNotice(null)
    setModalError(null)
    const purchaseProfileId = currentProfile?.id ?? null
    let outcomeRecorded = false
    trackProductEvent('store_purchase_started', { product_key: productKey }, purchaseProfileId)
    try {
      const result = await dispatch(purchaseStoreItem(productKey))
      if (purchaseStoreItem.fulfilled.match(result)) {
        outcomeRecorded = true
        trackProductEvent(
          'store_purchase_completed',
          { product_key: productKey },
          purchaseProfileId
        )
        const definition = getStoreProductDefinition(productKey)
        if (productKey === 'dramaMode' || productKey === 'vip') {
          dispatch(setGameUX({ dramaMode: true }))
        }
        setNotice(
          LOCAL_WEB_STORE_SANDBOX
            ? `Test purchase complete. ${definition.title} is unlocked in this browser.`
            : `${definition.title} is now permanently unlocked and active.`
        )
        if (productKey === 'vip' && result.payload.isActive) {
          closeProduct()
          requestCinematicPack()
        }
      } else if (purchaseStoreItem.rejected.match(result)) {
        outcomeRecorded = true
        trackProductEvent(
          'store_purchase_failed',
          { product_key: productKey, failure_reason: result.meta.failureReason ?? 'unknown' },
          purchaseProfileId
        )
        setModalError(result.payload ?? 'The purchase could not be completed.')
      }
    } catch (error) {
      if (!outcomeRecorded) {
        trackProductEvent(
          'store_purchase_failed',
          { product_key: productKey, failure_reason: classifyPurchaseFailure(error) },
          purchaseProfileId
        )
      }
      throw error
    } finally {
      purchaseLockRef.current = false
    }
  }

  function purchaseEyeoleanItem(productKey: EyeoleanStoreProductKey) {
    const product = getEyeoleanStoreProduct(productKey)
    setEyeoleanNotice(null)
    setEyeoleanError(null)

    if (!currentProfile) {
      setEyeoleanError('Choose a profile to use the Eyeros Store.')
      return
    }

    const progress = getEyeoleanPowerSeasonProgress(
      currentProfile,
      productKey,
      game.gameId,
      game.season
    )
    if (progress.uses >= product.maxSeasonUses) {
      setEyeoleanError(`Season use limit reached for ${product.title}.`)
      return
    }

    const price = getEyeoleanStorePurchasePrice(productKey, progress.purchases)
    if (price == null) {
      setEyeoleanError(`Season stock exhausted for ${product.title}.`)
      return
    }
    if (eyeoleanBalance < price) {
      setEyeoleanError(`You need ${(price - eyeoleanBalance).toLocaleString('en-US')} more Eyeros.`)
      return
    }

    const randomId =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`
    dispatch(
      purchaseEyeoleanStoreProduct({
        productKey,
        transactionId: `store:${productKey}:${randomId}`,
        gameId: game.gameId,
        season: game.season,
      })
    )
    trackProductEvent(
      'eyeolean_purchase_completed',
      {
        item_key: productKey,
        game_mode: game.expansionMode ?? game.mode,
        week: game.week,
        day: game.week,
      },
      currentProfile.id
    )
    setEyeoleanNotice(`${product.title} added to your inventory.`)
  }

  async function handleRestore() {
    if (busy || developerAccess) return
    setNotice(null)
    setModalError(null)
    const reconnecting = !storeState.billingAvailable
    const result = reconnecting ? await dispatch(initializeVip()) : await dispatch(restoreVip())
    if (restoreVip.fulfilled.match(result) || initializeVip.fulfilled.match(result)) {
      const ownedCount = STANDALONE_PRODUCT_KEYS.filter(
        (key) => result.payload.entitlements[key]
      ).length
      if (result.payload.isActive) {
        closeProduct()
        requestCinematicPack()
      }
      setNotice(
        !result.payload.billingAvailable
          ? 'The store is still unavailable. Check your connection and try again.'
          : result.payload.isActive || ownedCount > 0
            ? 'Your purchases have been restored.'
            : reconnecting
              ? 'Store connected. Available purchases are ready.'
              : 'No owned products were found for this store account.'
      )
    } else if (restoreVip.rejected.match(result) || initializeVip.rejected.match(result)) {
      setModalError(result.payload ?? 'Purchases could not be restored.')
    }
  }

  const selectedDefinition =
    selectedProductKey == null ? null : getStoreProductDefinition(selectedProductKey)
  const selectedOwned = selectedProductKey == null ? false : ownsProduct(selectedProductKey)
  const selectedIncludedWithVip =
    !developerAccess &&
    selectedProductKey != null &&
    selectedProductKey !== 'vip' &&
    storeState.isActive &&
    !storeState.entitlements[selectedProductKey]

  return (
    <main className="vip-store">
      <header className="vip-store__header">
        <h1>BIGEYE MARKETFACE</h1>
        {LOCAL_WEB_STORE_SANDBOX ? (
          <span className="vip-store__active-badge">Test Store · No Charge</span>
        ) : developerAccess ? (
          <span className="vip-store__active-badge">VIP Dev Access</span>
        ) : (
          storeState.isActive && <span className="vip-store__active-badge">VIP Owned</span>
        )}
        <GameBackButton
          className="vip-store__back"
          label={competitionReturn ? 'Back to competition' : 'Go back'}
          title={competitionReturn ? 'Back to competition' : undefined}
          onClick={goBack}
        />
      </header>

      {realityPreview && (realityPreview.canClaim || realityPreview.expiresAt !== null) && (
        <GameButton
          label={t('realityPreview.button')}
          variant="secondary_wide"
          onClick={realityPreview.open}
        />
      )}

      <nav className="vip-store__shelf-nav" aria-label="Store categories">
        {STORE_SHELVES.map((shelf) => (
          <button
            type="button"
            key={shelf.id}
            aria-pressed={activeShelf === shelf.id}
            onClick={() => {
              setActiveShelf(shelf.id)
              trackProductEvent('store_shelf_selected', { shelf_id: shelf.id }, currentProfile?.id)
            }}
          >
            {shelf.label}
          </button>
        ))}
      </nav>

      {activeShelf === 'powers' && (
        <section className="vip-store__standalone" aria-labelledby="eyeolean-items-title">
          <div className="vip-store__section-heading">
            <p className="vip-store__eyebrow">Use your balance</p>
            <h2 id="eyeolean-items-title">Power Market</h2>
          </div>
          <div
            className="vip-store__wallet vip-store__wallet-row"
            aria-label="Eyeros wallet balance"
          >
            <span>Wallet</span>
            <span className="vip-store__wallet-balance">
              <strong>{eyeoleanBalance.toLocaleString('en-US')}</strong>
              <small>Eyeros</small>
            </span>
          </div>

          <div className="vip-store__product-grid vip-store__product-grid--powers">
            {EYEOLEAN_STORE_PRODUCT_KEYS.map((productKey) => {
              const product = getEyeoleanStoreProduct(productKey)
              const modeResolution = getEyeoleanPowerModeResolution(game, productKey)
              const modeRule = modeResolution.rule
              const owned = eyeoleanInventory[productKey] ?? 0
              const progress = getEyeoleanPowerSeasonProgress(
                currentProfile,
                productKey,
                game.gameId,
                game.season
              )
              const nextPrice = getEyeoleanStorePurchasePrice(productKey, progress.purchases)
              const seasonUseLimitReached = progress.uses >= product.maxSeasonUses
              const seasonStockExhausted = nextPrice == null
              const canBuy =
                Boolean(currentProfile) &&
                nextPrice != null &&
                !seasonUseLimitReached &&
                eyeoleanBalance >= nextPrice &&
                modeRule?.available === true
              return (
                <article className="vip-store__product vip-store__product--power" key={productKey}>
                  <span className="vip-store__product-icon" aria-hidden="true">
                    {productKey === 'extra_vote'
                      ? '2×'
                      : productKey === 'remove_vote'
                        ? '−1'
                        : productKey === 'immunity'
                          ? '✦'
                          : '🛡️'}
                  </span>
                  <span className="vip-store__product-copy">
                    <span className="vip-store__product-heading">
                      <span className="vip-store__product-title">
                        {modeRule?.available ? modeRule.title : product.title}
                      </span>
                      <span className="vip-store__power-meta" aria-label="Power inventory status">
                        <span>Owned ×{owned}</span>
                        <span>
                          Uses {progress.uses}/{product.maxSeasonUses}
                        </span>
                      </span>
                    </span>
                    <span className="vip-store__product-description">
                      {product.shortDescription}
                    </span>
                    <strong className="vip-store__power-price">
                      {nextPrice == null
                        ? 'Season stock exhausted'
                        : nextPrice.toLocaleString('en-US')}
                    </strong>
                  </span>
                  <span className="vip-store__power-action">
                    <button
                      type="button"
                      onClick={() => purchaseEyeoleanItem(productKey)}
                      disabled={!canBuy}
                      title={
                        !modeRule?.available
                          ? (modeResolution.unavailableReason ?? undefined)
                          : undefined
                      }
                      aria-label={
                        nextPrice == null
                          ? `${product.title} season stock exhausted`
                          : `Buy ${product.title} for ${nextPrice.toLocaleString('en-US')} Eyeros`
                      }
                    >
                      {!currentProfile
                        ? 'Profile required'
                        : !modeRule?.available
                          ? 'Unavailable'
                          : seasonUseLimitReached
                            ? 'Season limit'
                            : seasonStockExhausted
                              ? 'Sold out'
                              : canBuy
                                ? progress.purchases === 0
                                  ? 'Buy'
                                  : 'Buy 2nd'
                                : 'Not enough'}
                    </button>
                  </span>
                </article>
              )
            })}
          </div>

          {(eyeoleanNotice || eyeoleanError) && (
            <p
              className={
                eyeoleanError ? 'vip-store__notice vip-store__notice--error' : 'vip-store__notice'
              }
              role="status"
              aria-live="polite"
            >
              {eyeoleanError || eyeoleanNotice}
            </p>
          )}
        </section>
      )}

      {activeShelf === 'all-access' && (
        <section
          className="vip-store__card vip-store__vip-showcase"
          aria-labelledby="vip-plan-title"
        >
          <div className="vip-store__glow" aria-hidden="true" />
          <div className="vip-store__vip-intro">
            <div className="vip-store__bundle-heading">
              <span className="vip-store__bundle-icon" aria-hidden="true">
                <StoreProductIcon name={vipDefinition.icon} />
              </span>
              <div>
                <p className="vip-store__kicker">
                  {vipUpgradeOffer ? 'VIP upgrade · permanent' : 'VIP membership · permanent'}
                </p>
                <h2 id="vip-plan-title">{vipProduct?.title || vipDefinition.title}</h2>
              </div>
            </div>
            <p className="vip-store__description">
              {vipProduct?.description || vipDefinition.description}
            </p>
            {vipUpgradeOffer && (
              <p className="vip-store__description">
                Your owned standalone features qualify for VIP upgrade pricing. 75% of their
                configured value is credited, rounded to the nearest supported store tier.
              </p>
            )}
          </div>

          <div className="vip-store__vip-collection">
            <div className="vip-store__vip-collection-heading">
              <span>Your complete collection</span>
              <strong>{vipDefinition.benefits.length} unlocks</strong>
            </div>
            <ul className="vip-store__benefits">
              {vipDefinition.benefits.map((benefit) => (
                <li key={benefit}>
                  <CheckIcon />
                  <span>
                    <strong>{benefit}</strong>
                    <small>
                      {VIP_BENEFIT_HIGHLIGHTS[benefit] || 'Permanently included with VIP.'}
                    </small>
                  </span>
                </li>
              ))}
            </ul>
          </div>

          <div className="vip-store__bundle-purchase">
            <div className="vip-store__price">
              <strong
                className={
                  vipProduct || effectiveVipActive ? undefined : 'vip-store__price-unavailable'
                }
              >
                {vipPriceLabel}
              </strong>
              {vipProduct && !effectiveVipActive && !developerAccess && (
                <span>{vipUpgradeOffer ? 'VIP upgrade · 75% credit applied' : 'one time'}</span>
              )}
            </div>

            <button
              type="button"
              className="marketplace-vip-button vip-store__primary"
              onClick={() => selectProduct('vip')}
              disabled={busy}
            >
              {effectiveVipActive
                ? 'View VIP access'
                : vipUpgradeOffer
                  ? 'Explore VIP upgrade'
                  : 'Explore VIP'}
            </button>
          </div>
        </section>
      )}

      {activeShelf === 'game-modes' && (
        <section className="vip-store__standalone" aria-labelledby="game-modes-title">
          <div className="vip-store__section-heading">
            <p className="vip-store__eyebrow">Pick your format</p>
            <h2 id="game-modes-title">Play a different game</h2>
            <p>Three distinct ways to change how the season plays.</p>
          </div>

          <div className="vip-store__product-grid vip-store__product-grid--featured vip-store__product-grid--game-modes">
            {GAME_MODE_PRODUCT_KEYS.map((productKey) => {
              const definition = getStoreProductDefinition(productKey)
              const product = storeState.products[productKey]
              const owned = ownsProduct(productKey)
              const includedWithVip =
                !developerAccess && storeState.isActive && !storeState.entitlements[productKey]
              return (
                <button
                  type="button"
                  className="vip-store__product"
                  data-theme={definition.visualTheme}
                  key={productKey}
                  onClick={() => selectProduct(productKey)}
                  disabled={busy}
                  aria-label={`Open ${definition.title}`}
                >
                  <span className="vip-store__product-icon" aria-hidden="true">
                    <StoreProductIcon name={definition.icon} />
                  </span>
                  <span className="vip-store__product-copy">
                    <span className="vip-store__product-title">
                      {product?.title || definition.title}
                    </span>
                    <span className="vip-store__product-description">
                      <span className="vip-store__product-tagline">{definition.shortTagline}</span>
                      <span className="vip-store__product-details">
                        {definition.fullDescription}
                      </span>
                    </span>
                  </span>
                  <span className="vip-store__product-footer">
                    <strong>
                      {developerAccess
                        ? 'Developer access'
                        : includedWithVip
                          ? 'Included with VIP'
                          : owned
                            ? 'Owned'
                            : product?.price || 'Price unavailable'}
                    </strong>
                  </span>
                </button>
              )
            })}
          </div>
        </section>
      )}

      {activeShelf === 'season-expansions' && (
        <section className="vip-store__standalone" aria-labelledby="season-expansions-title">
          <div className="vip-store__section-heading">
            <p className="vip-store__eyebrow">Add another layer</p>
            <h2 id="season-expansions-title">Expand the house</h2>
            <p>Audience pressure or a sharper social game, whenever you want it.</p>
          </div>

          <div className="vip-store__product-grid vip-store__product-grid--featured">
            {EXPANSION_PRODUCT_KEYS.map((productKey) => {
              const definition = getStoreProductDefinition(productKey)
              const product = storeState.products[productKey]
              const owned = ownsProduct(productKey)
              const includedWithVip =
                !developerAccess && storeState.isActive && !storeState.entitlements[productKey]
              return (
                <button
                  type="button"
                  className="vip-store__product"
                  data-theme={definition.visualTheme}
                  key={productKey}
                  onClick={() => selectProduct(productKey)}
                  disabled={busy}
                  aria-label={`Open ${definition.title}`}
                >
                  <span className="vip-store__product-icon" aria-hidden="true">
                    <StoreProductIcon name={definition.icon} />
                  </span>
                  <span className="vip-store__product-copy">
                    <span className="vip-store__product-title">{definition.title}</span>
                    <span className="vip-store__product-description">
                      <span className="vip-store__product-tagline">{definition.shortTagline}</span>
                      <span className="vip-store__product-details">
                        {definition.fullDescription}
                      </span>
                    </span>
                  </span>
                  <span className="vip-store__product-footer">
                    <strong>
                      {developerAccess
                        ? 'Developer access'
                        : includedWithVip
                          ? 'Included with VIP'
                          : owned
                            ? 'Owned'
                            : product?.price || 'Price unavailable'}
                    </strong>
                  </span>
                </button>
              )
            })}
          </div>
        </section>
      )}

      {activeShelf === 'extras' && (
        <section
          className="vip-store__standalone vip-store__standalone--extras"
          aria-labelledby="extras-title"
        >
          <div className="vip-store__section-heading">
            <p className="vip-store__eyebrow">Finish your setup</p>
            <h2 id="extras-title">Extras</h2>
            <p>Premium challenges, fewer interruptions, and extra Survival recoveries.</p>
          </div>

          <div className="vip-store__product-grid vip-store__product-grid--extras">
            {UTILITY_PRODUCT_KEYS.map((productKey) => {
              const definition = getStoreProductDefinition(productKey)
              const product = storeState.products[productKey]
              const owned = ownsProduct(productKey)
              const includedWithVip =
                !developerAccess && storeState.isActive && !storeState.entitlements[productKey]
              return (
                <button
                  type="button"
                  className="vip-store__product"
                  data-theme={definition.visualTheme}
                  key={productKey}
                  onClick={() => selectProduct(productKey)}
                  disabled={busy}
                  aria-label={`Open ${definition.title}`}
                >
                  <span className="vip-store__product-icon" aria-hidden="true">
                    <StoreProductIcon name={definition.icon} />
                  </span>
                  <span className="vip-store__product-copy">
                    <span className="vip-store__product-title">{definition.title}</span>
                    <span className="vip-store__product-description">
                      <span className="vip-store__product-tagline">{definition.shortTagline}</span>
                      <span className="vip-store__product-details">
                        {definition.fullDescription}
                      </span>
                    </span>
                  </span>
                  <span className="vip-store__product-footer">
                    <strong>
                      {developerAccess
                        ? 'Developer access'
                        : includedWithVip
                          ? 'Included with VIP'
                          : owned
                            ? 'Owned'
                            : product?.price || 'Price unavailable'}
                    </strong>
                    <span className="vip-store__product-details-link" aria-hidden="true">
                      View details <span aria-hidden="true">›</span>
                    </span>
                  </span>
                </button>
              )
            })}
          </div>
          <SurvivalRunsProduct />
        </section>
      )}

      {activeShelf === 'all-access' && (
        <section className="vip-store__restore-panel">
          <button
            type="button"
            className="vip-store__restore"
            onClick={() => void handleRestore()}
            disabled={busy || (!storeState.billingAvailable && !canReconnect) || developerAccess}
          >
            {storeState.status === 'restoring'
              ? 'Restoring...'
              : storeState.status === 'loading'
                ? 'Connecting...'
                : !storeState.billingAvailable && canReconnect
                  ? 'Reconnect to Store'
                  : 'Restore Purchases'}
          </button>
          {LOCAL_WEB_STORE_SANDBOX && (
            <button
              type="button"
              className="vip-store__restore"
              onClick={() => void resetTestPurchases()}
              disabled={busy}
            >
              Reset test purchases
            </button>
          )}

          {!developerAccess && !storeState.billingAvailable && storeState.status !== 'loading' && (
            <p className="vip-store__availability">
              {canReconnect
                ? 'The store connection is unavailable. Reconnect to load prices and purchases.'
                : 'Purchases appear here when the app is installed from Apple App Store or Google Play.'}
            </p>
          )}
          {(notice || (selectedProductKey == null && storeState.error)) && (
            <p
              className={
                storeState.error
                  ? 'vip-store__notice vip-store__notice--error'
                  : 'vip-store__notice'
              }
              role="status"
              aria-live="polite"
            >
              {notice || storeState.error}
            </p>
          )}
        </section>
      )}

      {activeShelf === 'all-access' && (
        <p className="vip-store__terms">
          {LOCAL_WEB_STORE_SANDBOX
            ? 'Purchases are simulated and stay in this browser. No payment is collected.'
            : 'These are one-time, non-consumable purchases charged to your Apple or Google account. Use Restore Purchases after reinstalling or moving to another device.'}{' '}
          <button type="button" onClick={() => navigate('/legal')}>
            Privacy and terms
          </button>
        </p>
      )}

      {selectedDefinition && selectedProductKey && (
        <StoreProductModal
          definition={selectedDefinition}
          product={storeState.products[selectedProductKey]}
          owned={selectedOwned}
          includedWithVip={selectedIncludedWithVip}
          billingAvailable={developerAccess ? false : storeState.billingAvailable}
          canReconnect={canReconnect}
          purchasing={
            storeState.status === 'purchasing' &&
            storeState.activePurchaseKey === selectedProductKey
          }
          restoring={storeState.status === 'restoring' || storeState.status === 'loading'}
          error={modalError}
          notice={notice}
          onClose={() => {
            if (storeState.status !== 'purchasing') closeProduct()
          }}
          onPurchase={() => void handlePurchase(selectedProductKey)}
          onRestore={() => void handleRestore()}
          onNavigate={(route) => {
            setSelectedProductKey(null)
            navigate(route)
          }}
        />
      )}
    </main>
  )
}
