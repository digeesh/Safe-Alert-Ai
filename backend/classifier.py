"""Small supervised text classifier. Unknown is returned for weak evidence."""
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import make_pipeline

EXAMPLES = {
    "Medical Emergency": ["I feel very sick and need medical help", "Someone is having chest pain", "I cannot breathe please get an ambulance", "There is a medical injury and bleeding", "I think someone has fainted", "I need a doctor urgently"],
    "Personal Safety": ["Someone is following me", "I feel unsafe and need police", "Someone is threatening me", "I am being attacked", "Someone is trying to break into my house", "I need help with a dangerous person"],
    "Fire Emergency": ["There is a fire in the building", "My kitchen is on fire", "I see smoke and flames", "The house is burning", "Please send firefighters", "There is a fire spreading upstairs"],
    "Lost Person Assistance": ["I am lost and cannot find my way", "My child is missing", "We cannot find our friend", "I am separated from my family", "A person has gone missing", "I am lost in an unfamiliar place"],
    "General Emergency": ["There has been an emergency and we need help", "Please send general assistance", "There was an accident and we need help", "We need emergency assistance urgently", "There is a dangerous situation", "Please get help for this emergency"],
}
texts = [s for samples in EXAMPLES.values() for s in samples]
labels = [label for label, samples in EXAMPLES.items() for _ in samples]
model = make_pipeline(TfidfVectorizer(ngram_range=(1, 2), sublinear_tf=True),
                      LogisticRegression(max_iter=500, C=8))
model.fit(texts, labels)
CATEGORIES = [*EXAMPLES, "Other / Unknown"]

def classify(text):
    if not text.strip():
        return {"category": "Other / Unknown", "reason": "No description provided."}
    vector = model[0].transform([text])
    probs = model.predict_proba([text])[0]
    if vector.nnz < 2 or max(probs) < 0.40:
        return {"category": "Other / Unknown", "reason": "The description needs human review."}
    category = model.classes_[probs.argmax()]
    return {"category": str(category), "reason": "Suggested from the description. Please review and correct if needed."}
