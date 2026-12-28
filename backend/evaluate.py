"""Evaluate against small, independently written examples. Results are illustrative."""
from classifier import classify

HOLDOUT = [
    ("I have severe chest pain and need an ambulance", "Medical Emergency"),
    ("My friend is bleeding and needs a doctor", "Medical Emergency"),
    ("Someone is threatening me outside my home", "Personal Safety"),
    ("I am being followed and feel unsafe", "Personal Safety"),
    ("There are flames and smoke in our apartment", "Fire Emergency"),
    ("The office building is on fire", "Fire Emergency"),
    ("My child is missing in the park", "Lost Person Assistance"),
    ("I am lost and cannot find my family", "Lost Person Assistance"),
    ("Please send general emergency assistance", "General Emergency"),
    ("We need help with a dangerous situation", "General Emergency"),
    ("Hello", "Other / Unknown"),
    ("Purple umbrella", "Other / Unknown"),
]

if __name__ == "__main__":
    correct = 0
    for text, expected in HOLDOUT:
        predicted = classify(text)["category"]
        correct += predicted == expected
        print(f"{predicted:24} | expected {expected:24} | {text}")
    print(f"Illustrative holdout accuracy: {correct}/{len(HOLDOUT)}")
    print("This small example set does not establish real-world accuracy.")
