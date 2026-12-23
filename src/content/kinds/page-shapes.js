/**
 * The names each page's copy must hold, by page key: the contract between the frontend's
 * templates and the content (spec 003 research R3). A page item must have every name its page
 * lists in `text`, `prose` and `media`; it may have more. A page key not listed here is refused.
 *
 * The names grow page by page as the frontend's templates are built: a template asks only for
 * names listed here, so the export and the import catch missing copy before a reader does.
 */
const keys = [
  'about',
  'accessibility',
  'area-page',
  'assess',
  'assess-missions',
  'assess-navigation',
  'assess-personas',
  'assess-teams',
  'assess-themes',
  'challenges',
  'diagram-assembly-line',
  'diagram-delivery-passport',
  'diagram-evidence-stack',
  'diagram-inquiry-stack',
  'diagram-know-before-team',
  'diagram-know-before-you-build',
  'diagram-living-land-shift',
  'diagram-prevent-reconcile',
  'diagram-prevent-reconcile-shift',
  'diagram-proactive-funding',
  'experiment-page',
  'home',
  'how-we-got-here',
  'how-we-got-here-pipeline-check',
  'inspired-by',
  'layout',
  'publication',
  'story-page',
  'styleguide',
  'workshop'
]

const empty = () => ({ text: [], prose: [], media: [] })

/** @type {Record<string, { text: string[], prose: string[], media: string[] }>} */
export const pageShapes = Object.fromEntries(keys.map((key) => [key, empty()]))

// The layout every page shares: the skip link, the header and its menu, and the footer
pageShapes.layout.text.push(
  'metaTitle',
  'metaDescription',
  'skipLinkText',
  'headerWordmark',
  'headerHomeLabel',
  'menuButtonText',
  'menuButtonCloseText',
  'navLabel',
  'navStoriesLinkText',
  'navInvestmentLinkText',
  'footerText'
)
pageShapes.layout.media.push('favicon')

// The home page: the hero, the briefing, the two signposts and the area cards. Its title, standfirst
// and briefing are the pack's landing.
pageShapes.home.text.push(
  'heroUpdatedText',
  'heroJumpLinkText',
  'briefingLabel',
  'briefingHeading',
  'storiesEyebrow',
  'storiesHeadingStart',
  'storiesHeadingMark',
  'storiesHeadingEnd',
  'storiesText',
  'storiesActionText',
  'storiesVoiceQuote',
  'storiesMoreText',
  'investmentEyebrow',
  'investmentHeadingStart',
  'investmentHeadingMark',
  'investmentHeadingEnd',
  'investmentText',
  'investmentActionText',
  'areaIndexEyebrow',
  'areaIndexHeading',
  'areaIndexIntro',
  'areaCardCountCard',
  'areaCardCountCards',
  'areaCardCountEntry',
  'areaCardCountEntries'
)

// The parts every area page shares: the hero, the contents label and the footer
pageShapes['area-page'].text.push(
  'metaTitle',
  'backLinkText',
  'exportLinkText',
  'contentsLabel',
  'footerPreviousLabel',
  'footerPreviousLink',
  'footerAllAreasLabel',
  'footerAllAreasLink',
  'footerNextLabel',
  'footerNextLink',
  'footerStartLabel',
  'footerStartLink'
)
// An experiment's card, on the sequencing and hub areas
pageShapes['area-page'].text.push('openExperimentText', 'sharedCardHome')
// The sequencing area's tiers and connectors, worded for one card or more in the last tier
pageShapes['area-page'].text.push(
  'sequenceFirstTier',
  'sequenceFirstConnector',
  'sequenceSecondTier',
  'sequenceSecondConnectorOne',
  'sequenceSecondConnectorMany',
  'sequenceThirdTierOne',
  'sequenceThirdTierMany'
)
// The hub area's labels
pageShapes['area-page'].text.push(
  'hubCoreLabel',
  'hubConnectorLabel',
  'hubFlavoursLabel'
)
// The stages area's loop, its concept video, and the ways to answer a stage. The video itself, in
// media as conceptVideo, conceptVideoPoster and conceptVideoCaptions, is optional: this public
// repo holds no video, so the made-up package has none
pageShapes['area-page'].text.push(
  'policyLoopHeading',
  'conceptVideoTitle',
  'conceptVideoLabel',
  'conceptVideoCaption',
  'conceptVideoLinkText',
  'conceptVideoBackText',
  'conceptVideoCaptionsTrackLabel',
  'nestedAlternativesLabel',
  'nestedAlternativeTitle',
  'nestedAlternativeLimit'
)
// The themes area's groups and entries, and the wild cards' stamp
pageShapes['area-page'].text.push(
  'themeGroupsLabel',
  'themeGroupCount',
  'newIdeaLabel',
  'comingSoonText',
  'wildCardStamp'
)

// The experiment page (spec 003 T027)

// The hero and the page's title
pageShapes['experiment-page'].text.push(
  'metaTitle',
  'backLinkText',
  'eyebrow',
  'wildCardStamp',
  'heroIllustrationTitle'
)

// The problem, the evidence and the idea
pageShapes['experiment-page'].text.push(
  'problemHeading',
  'evidenceHeading',
  'evidenceSummary',
  'quotesHeading',
  'evidenceGapLabel',
  'ideaHeading',
  'ideaNoteLabel',
  'figureOpensInNewTab',
  'passportCountLine',
  'passportGroupCountOne',
  'passportGroupCountMany'
)

// The potential benefits
pageShapes['experiment-page'].text.push(
  'benefitsHeading',
  'whereLabel',
  'whereTagFarming',
  'whereTagWaste',
  'whereTagTrade',
  'whoLabel',
  'whatLabel',
  'whyLabel',
  'statsContextNote',
  'pointsHeading'
)

// The example, with its perspective and domain tabs and its videos
pageShapes['experiment-page'].text.push(
  'exampleHeading',
  'exampleSceneLabel',
  'perspectiveTabsLabel',
  'domainTabsLabel',
  'domainTabFarming',
  'domainTabWaste',
  'domainTabTrade',
  'domainOutcomeLabel',
  'openLinkedExperiment',
  'exampleIllustrationTitle',
  'silentVideoLabel',
  'videoPlayText',
  'videoPauseText',
  'videoPlayLabel',
  'videoPauseLabel',
  'videoCaptionsTrackLabel'
)

// The smallest experiment, and its make-or-break question on the back of a flip card
pageShapes['experiment-page'].text.push(
  'smallestHeading',
  'flipFrontLabel',
  'flipBackLabel',
  'flipHint',
  'flipTurnOverText',
  'flipTurnOverLabel',
  'flipTurnBackText',
  'flipTurnBackLabel',
  'makeOrBreakLabel',
  'whyFirstLabel',
  'stopIfLabel'
)

// Connected ideas, the experiment's details, and how to test it
pageShapes['experiment-page'].text.push(
  'connectionsHeading',
  'inPackHeading',
  'defraWorkHeading',
  'newIdeaLabel',
  'comingSoonText',
  'metadataLabel',
  'runAloneLabel',
  'standaloneText',
  'notStandaloneText',
  'priorityOutcomesLabel',
  'exploreSummary',
  'hypothesisHeading',
  'howItCouldWorkHeading',
  'aiOpportunityHeading',
  'stillToLearnHeading',
  'cautionHeading'
)

// The pager to the experiments either side
pageShapes['experiment-page'].text.push(
  'pagerPreviousLabel',
  'pagerPreviousLink',
  'pagerNextLabel',
  'pagerNextLink',
  'pagerReturnLabel',
  'pagerReturnFirstLink',
  'pagerReturnLastLink'
)

// The diagrams the site draws, each from its own page item (spec 003 T028). Lists are drawn in
// order, so each needs as many entries as its diagram has places for
pageShapes['diagram-evidence-stack'].text.push(
  'eyebrow',
  'foundationAriaLabel',
  'foundationTitle',
  'foundationSources',
  'graphAriaLabel',
  'graphTitle',
  'graphSubtitle',
  'graphImageTitle',
  'graphEntityLabels',
  'graphMeta',
  'capabilityAriaLabel',
  'capabilityKicker',
  'capabilityTitle',
  'capabilityPrompt',
  'branchesAriaLabel',
  'branchQuestions',
  'branchAnswers'
)
pageShapes['diagram-inquiry-stack'].text.push(
  'eyebrow',
  'foundationAriaLabel',
  'foundationTitle',
  'foundationSources',
  'engineAriaLabel',
  'engineTitle',
  'engineDimensions',
  'branchesAriaLabel',
  'branchQuestions',
  'branchHorizons',
  'branchAnswers'
)
pageShapes['diagram-assembly-line'].text.push(
  'stepKickers',
  'stepTitles',
  'passportSources',
  'contextFileDetail',
  'decideKicker',
  'branchQuestions',
  'apiEyebrow',
  'apiStepAriaLabels',
  'apiChecks',
  'apiOutputs',
  'apiBranchAnswers',
  'uiEyebrow',
  'uiStepAriaLabels',
  'uiChecks',
  'uiOutputs',
  'uiBranchAnswers'
)
pageShapes['diagram-know-before-you-build'].text.push(
  'eyebrow',
  'imageTitle',
  'imageDescription',
  'sourceLabels',
  'guideLabels',
  'guideNotes',
  'reachLabel',
  'reachNote',
  'audienceLabel',
  'caption'
)
pageShapes['diagram-prevent-reconcile'].text.push(
  'caption',
  'todayTitle',
  'todaySteps',
  'tomorrowTitle',
  'tomorrowSteps',
  'tomorrowQuote',
  'checkInformation'
)
pageShapes['diagram-prevent-reconcile'].prose.push('inconsistencyPanel')
pageShapes['diagram-prevent-reconcile-shift'].text.push(
  'intro',
  'join',
  'shiftFrom',
  'shiftTo'
)

// The two-column shifts the site draws (spec 003 T029)
pageShapes['diagram-proactive-funding'].text.push(
  'ariaLabel',
  'columnLabels',
  'columnTitles',
  'currentSteps',
  'proactiveSteps',
  'noteLead',
  'noteBody'
)
pageShapes['diagram-living-land-shift'].text.push(
  'ariaLabel',
  'columnLabels',
  'columnTitles',
  'reactiveSteps',
  'livingRecordSteps'
)
pageShapes['diagram-know-before-team'].text.push(
  'ariaLabel',
  'columnLabels',
  'columnTitles',
  'todaySteps',
  'withGuideSteps'
)

// The delivery passport's concept screens, a carousel of seven (spec 003 T033). Lists are drawn
// in order, so each needs as many entries as its screens have places for
pageShapes['diagram-delivery-passport'].text.push(
  'carouselAriaLabel',
  'carouselRoleDescription',
  'eyebrow',
  'disclaimer',
  'slideRoleDescription',
  'slideAriaLabel',
  'slideTitles',
  'slideLeads',
  'slideNotes',
  'previousLabel',
  'nextLabel',
  'dotLabel',
  'status',
  'screenLogotypeLines',
  'screenServiceName',
  'screenNavItems',
  'routeStageNames',
  'routeStageStatuses',
  'serviceCaption',
  'backToPassportLink',
  'describeCaption',
  'describeHeading',
  'describeLabels',
  'describeValues',
  'describeButton',
  'checkBackLink',
  'checkHeading',
  'checkKeys',
  'checkValues',
  'checkSuggestedNote',
  'checkChangeLink',
  'checkButton',
  'routeHeading',
  'routeHint',
  'routeWarning',
  'routeDoneTag',
  'routeButton',
  'passportHeading',
  'passportInset',
  'passportPlatformNote',
  'askCaption',
  'askHeading',
  'askSubheading',
  'askQuestion',
  'askAnswerIntro',
  'askAnswerItems',
  'askAnswerSource',
  'askInputPlaceholder',
  'askButton',
  'bookCaption',
  'bookHeading',
  'bookSummaryKeys',
  'bookStatus',
  'bookOwner',
  'bookSubheading',
  'bookChecks',
  'bookCheckResults',
  'bookButton',
  'readyPanelTitle',
  'readyPanelDetail',
  'readyStatusTag',
  'readyButton'
)

// The header the assess pages share: its wordmark and its links
pageShapes['assess-navigation'].text.push(
  'wordmarkText',
  'wordmarkAriaLabel',
  'navAriaLabel',
  'navLinkTexts'
)

// /assess: the signals, the labels, the candidates with their call filter and search, and the gates
pageShapes['assess'].text.push(
  'pageTitle',
  'pageDescription',
  'heroTitle',
  'illustrationBadge',
  'methodHeading',
  'methodNumbers',
  'methodTitles',
  'methodQuestions',
  'methodDetails',
  'contextEyebrow',
  'contextHeading',
  'contextIntro',
  'contextCallLabels',
  'contextCallHeadings',
  'contextCallDetails',
  'boardHeading',
  'boardViewLinkTexts',
  'boardShownStatus',
  'searchLabel',
  'searchPlaceholder',
  'callFiltersAriaLabel',
  'callFilterAllText',
  'miniSignalValueLetter',
  'miniSignalEvidenceLetter',
  'miniSignalLearnabilityLetter',
  'miniSignalValueHidden',
  'miniSignalEvidenceHidden',
  'miniSignalLearnabilityHidden',
  'callCopyDoFirst',
  'callCopyLearnFirst',
  'callCopyFoundationalEnabler',
  'callCopyStrategicBet',
  'callCopyLater',
  'readExperimentLinkText',
  'signalValueLabel',
  'signalEvidenceLabel',
  'signalLearnabilityLabel',
  'signalLevelHigh',
  'signalLevelMedium',
  'signalLevelLow',
  'signalValueNote',
  'signalEvidenceNote',
  'signalLearnabilityNote',
  'testShapeLabel',
  'durationLabel',
  'coreTeamLabel',
  'coreTeamValue',
  'emptyMessage',
  'gatesEyebrow',
  'gatesHeading',
  'gateNames',
  'gateMeanings',
  'gatesFootnote'
)

// /assess/missions: the missions, and the experiments in a group for each, with a mission filter and search
pageShapes['assess-missions'].text.push(
  'pageTitle',
  'pageDescription',
  'heroTitle',
  'heroIntro',
  'indexHeading',
  'indexMissionLabel',
  'indexCountHidden',
  'boardEyebrow',
  'boardHeading',
  'boardShownStatus',
  'searchLabel',
  'searchPlaceholder',
  'showAllButton',
  'groupNumberLabel',
  'groupPrimaryCount',
  'cardExperimentLabel',
  'cardAlsoSupportsLabel',
  'cardAlsoSupportsMission',
  'cardValueChainLabel',
  'cardLinkText',
  'cardLinkHidden',
  'groupEmptyMessage',
  'emptyMessage',
  'footnote'
)

// /assess/teams: the delivery teams, and the experiments in a lane for each, with a team filter and search
pageShapes['assess-teams'].text.push(
  'pageTitle',
  'pageDescription',
  'heroTitle',
  'heroIntro',
  'profilesHeading',
  'profilesIntro',
  'profileBestWhenLabel',
  'profileWatchForLabel',
  'boardEyebrow',
  'boardHeading',
  'boardShownStatus',
  'searchLabel',
  'searchPlaceholder',
  'teamFiltersAriaLabel',
  'teamFilterAllText',
  'ticketExperimentLabel',
  'ticketFirstTestLabel',
  'ticketFirstTestDetail',
  'ticketAlsoFitsLabel',
  'ticketLinkText',
  'ticketLinkHidden',
  'emptyMessage',
  'conversationEyebrow',
  'conversationHeading',
  'conversationNumbers',
  'conversationQuestions',
  'conversationDetails'
)

// /assess/personas: the people, and the experiments that answer each one's question
pageShapes['assess-personas'].text.push(
  'pageTitle',
  'pageDescription',
  'heroTitle',
  'heroIntro',
  'rosterHeading',
  'rosterMatchCountOne',
  'rosterMatchCountOther',
  'profileGroupLine',
  'profilePortraitAlt',
  'profileQuestion',
  'answersHeading',
  'answersIntro',
  'experimentLinkAriaLabel',
  'experimentLabel',
  'experimentLinkText',
  'noteHeading',
  'noteText'
)

// /assess/themes: the themes, and the experiments in each
pageShapes['assess-themes'].text.push(
  'pageTitle',
  'pageDescription',
  'heroTitle',
  'heroIntro',
  'jumpLinksAriaLabel',
  'themeLabel',
  'themeExperimentCountOne',
  'themeExperimentCountOther',
  'thumbnailAriaLabel',
  'thumbnailExperimentLabel',
  'noteHeading',
  'noteText'
)

// /workshop and /assess/workshop: notes on each experiment, kept in the browser
pageShapes['workshop'].text.push(
  'pageTitle',
  'pageDescription',
  'heading',
  'intro',
  'saveNotesButton',
  'copyShareLinkButton',
  'downloadNotesButton',
  'downloadWordNotesLinkText',
  'saveEditableCopyButton',
  'openWorkshopLinkText',
  'statusLoading',
  'statusSharedSnapshot',
  'statusRestored',
  'statusAutoSave',
  'statusLoadFailed',
  'statusSaved',
  'statusSavingUnavailable',
  'statusShareTooLong',
  'statusPreviewLinkCopied',
  'statusSnapshotLinkCopied',
  'statusCopyManually',
  'confirmReplaceWithSnapshot',
  'shareLinkLabel',
  'thumbnailAriaLabel',
  'experimentEyebrow',
  'readExperimentLinkText',
  'newTabHidden',
  'notesLabel',
  'notesLabelHidden',
  'notesPlaceholder',
  'noNotesCaptured',
  'downloadFileName',
  'downloadDefaultTitle',
  'downloadFacilitatorLine',
  'downloadExperimentLine',
  // What the page says without JavaScript, which the notes need (spec 003, FR-013)
  'noScriptMessage'
)
pageShapes['workshop'].media.push('wordNotes')

// /about: the team behind the pack and what it offers
pageShapes['about'].text.push(
  'metaTitle',
  'metaDescription',
  'headerWordmark',
  'headerHomeLabel',
  'navLabel',
  'navLinkTexts',
  'heroTitle',
  'offerEyebrow',
  'offerHeading',
  'offerMissions',
  'offerTitles',
  'offerBodies',
  'closingEyebrow',
  'closingText'
)
pageShapes['about'].prose.push('heroIntro')

// /accessibility: the accessibility statement, filled from the statement item
pageShapes['accessibility'].text.push(
  'metaTitle',
  'metaDescription',
  'eyebrow',
  'title',
  'howAccessibleHeading',
  'howAccessibleNoKnownIssues',
  'howAccessibleKnownIssues',
  'notYetTestedIntro',
  'feedbackHeading',
  'feedbackText',
  'reportingHeading',
  'reportingText',
  'enforcementHeading',
  'technicalHeading',
  'technicalText',
  'complianceHeading',
  'complianceFull',
  'compliancePartial',
  'nonAccessibleHeading',
  'nonAccessibleIntro',
  'nonComplianceHeading',
  'nonComplianceItem',
  'improvingHeading',
  'improvingText',
  'notYetTestedJoin',
  'preparationHeading',
  'preparedText',
  'testedText',
  'testingMethodText',
  'toolsJoin'
)
pageShapes['accessibility'].prose.push('intro', 'enforcement')

// /challenges: why Defra's data is hard to use, and where to push
pageShapes['challenges'].text.push(
  'metaTitle',
  'metaDescription',
  'headerWordmark',
  'headerHomeLabel',
  'navLabel',
  'navLinkTexts',
  'heroEyebrow',
  'heroTitle',
  'threadLabel',
  'threadIntro',
  'threadSteps',
  'threadOutro',
  'causesEyebrow',
  'causesHeading',
  'causeTitles',
  'cause1Paragraphs',
  'cause2Paragraphs',
  'cause2Bullets',
  'cause3Paragraphs',
  'cause3IntegrationRoles',
  'cause3IntegrationWork',
  'cause4Paragraphs',
  'cause4Emphasis',
  'cause5Paragraphs',
  'cause6Paragraphs',
  'cause6Bullets',
  'cause7Paragraphs',
  'cause7Quote',
  'leverageEyebrow',
  'leverageHeading',
  'leverageColumnHeadings',
  'leveragePoints',
  'leverageImpacts',
  'leverageWhys',
  'framingsEyebrow',
  'framingsHeading',
  'framings'
)

// /how-we-got-here: the chapters, the impact matrix, the set-aside ideas and the canvases
pageShapes['how-we-got-here'].text.push(
  'metaTitle',
  'metaDescription',
  'heroTag',
  'heroTitle',
  'heroLede',
  'funnelHeading',
  'funnelLabels',
  'railNavLabel',
  'railLabel',
  'railPosition',
  'nextLinkLabel',
  'iipHeading',
  'socialValueKicker',
  'driversHeading',
  'driversSource',
  'outcomesHeading',
  'equationLabel',
  'criterionLetters',
  'criterionShortNames',
  'equationResult',
  'impactScale',
  'deliverabilityScale',
  'criterionScaleLabel',
  'criterionLookForLabel',
  'screeningCheckLabel',
  'screeningIfLabel',
  'screeningThenLabel',
  'screeningCombineHeading',
  'screeningScoreHeading',
  'screeningScoreText',
  'screeningNote',
  'splitBarLabel',
  'splitBarSegmentLabel',
  'splitBarKeptLabel',
  'splitBarStepCount',
  'splitBarStepText',
  'setAsideHeading',
  'combinedHeading',
  'mergedSummary',
  'mergedItem',
  'ideaLinkText',
  'ideaChipText',
  'scoringIntro',
  'scoringNotesSummary',
  'matrixLabel',
  'matrixItemDescription',
  'matrixImpactAxis',
  'matrixDeliverabilityAxis',
  'matrixLegendKey',
  'matrixLegendIdeaHeading',
  'scoresLabel',
  'onTheLineLabel',
  'ledgerHeadings',
  'canvasValueHeading',
  'canvasScopeHeading',
  'canvasConstraintsHeading',
  'canvasSessionNotesHeading',
  'canvasIdeasLabel'
)
pageShapes['how-we-got-here'].prose.push('scoringNotes')

// /how-we-got-here/pipeline-check: how each idea sits with the work already in the pipeline
pageShapes['how-we-got-here-pipeline-check'].text.push(
  'metaTitle',
  'metaDescription',
  'heroTitle',
  'summaryLabel',
  'sourcesText',
  'sourcesJoin',
  'notPlacedReason',
  'filterLegend',
  'filterAllLabel',
  // The filter's button for readers without JavaScript, whose filter applies when chosen
  'filterApplyButton',
  'countStatus',
  'tableCaption',
  'tableHeadings',
  'ideaNumber',
  'setAsidePlace',
  'groupedPlace',
  'showFindingButton',
  'hideFindingButton',
  'noClosestDash',
  'noClosestHidden',
  'moreCount',
  'findingHeading',
  'noRelatedHeading',
  'noRelatedText'
)

// /inspired-by: the people who inspired the ideas, the connection map and the lanes. Each
// area's place on the map is its lane's `map`, not page copy
pageShapes['inspired-by'].text.push(
  'metaTitle',
  'metaDescription',
  'backLinkText',
  'backToTopLabel',
  'heroEyebrow',
  'heroTitle',
  'heroTitleHighlight',
  'heroStandfirst',
  'whyEyebrow',
  'whyHeading',
  'whyBody',
  'whyBodyHighlights',
  'visionPeopleLabel',
  'mapEyebrow',
  'mapHeading',
  'mapHint',
  'mapTitle',
  'mapBranchCaption',
  'mapAreaLabel',
  'mapWildCardLabel',
  'mapAreaLinkLabel',
  'mapPersonLinkLabel',
  'legendLabel',
  'legendInspired',
  'legendTied',
  'legendBranch',
  'lanesEyebrow',
  'lanesHeading',
  'laneBranchNote',
  'lanePeopleLabel',
  'personInspiredLabel',
  'personTiedLabel',
  'laneConnectorInspired',
  'laneConnectorBranch',
  'laneAreaEyebrow',
  'laneWildCardEyebrow',
  'laneWildCardTheme',
  'laneExperimentsLabelOne',
  'laneExperimentsLabelMany',
  'backToPackLink'
)

// /inspired-by/<person> and /<person>/<part>: the copy every story poster shares
pageShapes['story-page'].text.push(
  'metaTitle',
  'metaTitleWithParts',
  'metaDescriptionFallback',
  'notFoundTitle',
  'backLinkText',
  'eyebrow',
  'posterLabel',
  'posterLabelWithParts',
  'pagerLabel',
  'pagerPartLabel',
  'systemsFirstStepLabel',
  'systemsToolsLabel',
  'profileWishlistHeading',
  'stepsLabel',
  'stepsTagCsv',
  'stepsTagManualWork'
)

// /styleguide: the style guide's own copy
pageShapes['styleguide'].text.push(
  'metaTitle',
  'metaDescription',
  'headerWordmark',
  'headerHomeLabel',
  'navLabel',
  'navLinkTexts',
  'heroEyebrow',
  'heroTitle',
  'heroText',
  'sectionNumbers',
  'sectionTitles',
  'colourLede',
  'coreColoursHeading',
  'coreColourTokens',
  'coreColourValues',
  'coreColourRoles',
  'paletteHeading',
  'paletteLede',
  'paletteTokens',
  'paletteValues',
  'paletteTokenText',
  'paletteClassText',
  'swatchSample',
  'doLabel',
  'doText',
  'dontLabel',
  'dontText',
  'typographyLede',
  'typeSpecimenLabels',
  'typeSpecimenSamples',
  'spacingHeading',
  'spacingTokens',
  'spacingValues',
  'spacingLabels',
  'spacingTooltip',
  'spacingNote',
  'radiusHeading',
  'radiusCardValue',
  'radiusCardToken',
  'radiusPillSample',
  'radiusNote',
  'borderHeading',
  'borderCaption',
  'borderColumnHeadings',
  'borderWeights',
  'borderUses',
  'elevationLede',
  'elevationLabels',
  'elevationDetails',
  'componentsLede',
  'cardHeading',
  'cardNote',
  'compactCardHeading',
  'chipsHeading',
  'chipSamples',
  'capabilityHeading',
  'invertedHeading',
  'invertedSample',
  'experimentPageLede',
  'anatomyHeading',
  'anatomyLede',
  'anatomyCaption',
  'anatomyColumnHeadings',
  'anatomyNumbers',
  'anatomyTitles',
  'anatomyFields',
  'heroSpecimenHeading',
  'heroSpecimenLede',
  'backLinkNote',
  'washesHeading',
  'washTokenText',
  'washSample',
  'evidenceHeading',
  'evidenceNote',
  'smallestHeading',
  'smallestSampleTitle',
  'smallestSampleText',
  'writingRulesHeading',
  'writingRules',
  'illustrationLede',
  'illustrationNote',
  'motionLede',
  'motionCaption',
  'motionColumnHeadings',
  'motionNames',
  'motionTimings',
  'motionDetails',
  'accessibilityLede',
  'accessibilityCommitments',
  'dreamBigCardLabel'
)
pageShapes['styleguide'].prose.push(
  'monoRuleNote',
  'chipsNote',
  'capabilityNote',
  'liveExampleNote',
  'motionNote'
)

// Labels today's CSS wrote with content:, now from the copy (research R6)
pageShapes.styleguide.text.push('dreamBigCardLabel')

/** What a page item lacks of its page's shape, as problems for validateItem. */
export function shapeProblems({ key, data }, shapes = pageShapes) {
  const shape = shapes[key]
  if (!shape) {
    return [
      {
        field: 'key',
        message: `"key" must be one of the pages the site has, not ${JSON.stringify(key)}`
      }
    ]
  }

  return Object.entries(shape).flatMap(([map, names]) =>
    names
      .filter((name) => data?.[map]?.[name] === undefined)
      .map((name) => ({
        field: `data.${map}.${name}`,
        message: `"data.${map}.${name}" is required for the ${key} page`
      }))
  )
}
