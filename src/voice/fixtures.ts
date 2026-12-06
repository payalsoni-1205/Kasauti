/**
 * Demo samples: synthetic sentences (no real voices) and the drafts C's worker gives for them.
 * GENERATED from worker/src/extract (rules mapper) — do not edit by hand; regenerate if the extractor changes.
 * Demo mode uses these so nothing leaves the phone and no credits are spent.
 */
export const DEMO_SAMPLES = [
  {
    "id": "rate",
    "label": {
      "en": "Gold rate",
      "hi": "सोने का भाव"
    },
    "languageCode": "hi-IN",
    "transcript": "आज का भाव 62500 रुपये प्रति 10 ग्राम है",
    "drafts": [
      {
        "id": "q0",
        "key": "rate.price",
        "value": "62500",
        "unit": "rupees",
        "basis": {
          "perGrams": "10",
          "finenessPpt": null,
          "taxIncluded": null
        },
        "side": null,
        "sourceText": "62500 रुपये प्रति 10 ग्राम",
        "span": {
          "start": 10,
          "end": 36,
          "text": "62500 रुपये प्रति 10 ग्राम"
        },
        "status": "ready",
        "issues": [
          "confirm_rate_basis"
        ],
        "origin": "rules",
        "confirmed": false
      }
    ],
    "unused": [],
    "asks": [],
    "refused": []
  },
  {
    "id": "old",
    "label": {
      "en": "Old bangle",
      "hi": "पुराना कंगन"
    },
    "languageCode": "hi-IN",
    "transcript": "पुराने कंगन का वज़न 18.450 ग्राम, कटौती 8 प्रतिशत",
    "drafts": [
      {
        "id": "q0",
        "key": "piece.?.grossWeight",
        "value": "18.45",
        "unit": "grams",
        "side": "old",
        "sourceText": "18.450 ग्राम",
        "span": {
          "start": 20,
          "end": 32,
          "text": "18.450 ग्राम"
        },
        "status": "ready",
        "issues": [
          "gross_assumed",
          "which_piece"
        ],
        "origin": "rules",
        "confirmed": false
      },
      {
        "id": "q1",
        "key": "quote.old.?.deductionPct",
        "value": "8",
        "unit": "pct",
        "side": "old",
        "sourceText": "8 प्रतिशत",
        "span": {
          "start": 40,
          "end": 49,
          "text": "8 प्रतिशत"
        },
        "status": "ready",
        "issues": [
          "confirm_percent_base",
          "which_piece"
        ],
        "origin": "rules",
        "confirmed": false,
        "percentBase": null
      }
    ],
    "unused": [],
    "asks": [],
    "refused": []
  },
  {
    "id": "new",
    "label": {
      "en": "New necklace",
      "hi": "नया हार"
    },
    "languageCode": "en-IN",
    "transcript": "new necklace weight 24.3 grams, making 12 percent of gold value, GST 3 percent",
    "drafts": [
      {
        "id": "q0",
        "key": "piece.?.grossWeight",
        "value": "24.3",
        "unit": "grams",
        "side": "new",
        "sourceText": "24.3 grams",
        "span": {
          "start": 20,
          "end": 30,
          "text": "24.3 grams"
        },
        "status": "ready",
        "issues": [
          "gross_assumed",
          "which_piece"
        ],
        "origin": "rules",
        "confirmed": false
      },
      {
        "id": "q1",
        "key": "quote.new.?.making",
        "value": "12",
        "unit": "pct",
        "kind": "pct_of_gold",
        "side": "new",
        "sourceText": "12 percent",
        "span": {
          "start": 39,
          "end": 49,
          "text": "12 percent"
        },
        "status": "ready",
        "issues": [
          "which_piece"
        ],
        "origin": "rules",
        "confirmed": false,
        "percentBase": "gold_value"
      },
      {
        "id": "q2",
        "key": "quote.gst",
        "value": "3",
        "unit": "pct",
        "kind": "pct",
        "side": null,
        "sourceText": "3 percent",
        "span": {
          "start": 69,
          "end": 78,
          "text": "3 percent"
        },
        "status": "ready",
        "issues": [],
        "origin": "rules",
        "confirmed": false
      }
    ],
    "unused": [],
    "asks": [],
    "refused": []
  },
  {
    "id": "conflict",
    "label": {
      "en": "Two different rates",
      "hi": "दो अलग भाव"
    },
    "languageCode": "hi-IN",
    "transcript": "भाव 62500 रुपये प्रति 10 ग्राम, फिर बोले भाव 63000 रुपये प्रति 10 ग्राम",
    "drafts": [
      {
        "id": "q0",
        "key": "rate.price",
        "value": "62500",
        "unit": "rupees",
        "basis": {
          "perGrams": "10",
          "finenessPpt": null,
          "taxIncluded": null
        },
        "side": null,
        "sourceText": "62500 रुपये प्रति 10 ग्राम",
        "span": {
          "start": 4,
          "end": 30,
          "text": "62500 रुपये प्रति 10 ग्राम"
        },
        "status": "conflict",
        "issues": [
          "confirm_rate_basis",
          "competing_values"
        ],
        "origin": "rules",
        "confirmed": false
      },
      {
        "id": "q1",
        "key": "rate.price",
        "value": "63000",
        "unit": "rupees",
        "basis": {
          "perGrams": "10",
          "finenessPpt": null,
          "taxIncluded": null
        },
        "side": null,
        "sourceText": "63000 रुपये प्रति 10 ग्राम",
        "span": {
          "start": 45,
          "end": 71,
          "text": "63000 रुपये प्रति 10 ग्राम"
        },
        "status": "conflict",
        "issues": [
          "confirm_rate_basis",
          "competing_values"
        ],
        "origin": "rules",
        "confirmed": false
      }
    ],
    "unused": [],
    "asks": [],
    "refused": []
  }
] as const
