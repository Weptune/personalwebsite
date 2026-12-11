---
title: 'what should a world model forget when it looks again?'
description: 'a small test of what a world model keeps when a new frame only shows part of the world'
date: 2026-12-11
tags: ['ai', 'machine-learning']
image: './cover.jpg'
pinned: false
draft: false
---

Say you walk past an open doorway, turn the corner, and the lights go out. When they flicker back on for a second, the corridor in front of you, which was blocked a moment ago, is open, and then everything goes dark again. If someone asked you at that point whether the doorway behind you was still open, you would say yes without thinking about it, since nothing you saw in that second was about the doorway. You would update your belief about the corridor, though, because you saw that part change.

A world model has to make the same call every time a new frame comes in. A frame only covers what the camera is pointed at, so if something the model remembers is missing from it, either the world changed or the camera is looking somewhere else. Those two cases call for opposite updates, and nothing in a next-frame prediction loss tells the model which one it's in.

I wanted to know whether a small learned world model gets this right, and whether the usual way of scoring it would even notice if it didn't. This post goes through the test I built, what came out of it, and the part that surprised me most: the model that got it right wasn't doing what I built it to do. The full paper, with every table, is on Zenodo at [doi.org/10.5281/zenodo.25075704](https://doi.org/10.5281/zenodo.25075704).

The models are small, about 860k parameters each, and they live in a simulated maze rendered at 64×48 pixels, with everything here happening at one junction. I kept the setting small on purpose so that every claim could be checked exactly, which also means none of this is a direct claim about large world models.

---

## The junction

The test is that scene, turned into a maze junction. The agent faces a side passage and sees that it's open. It turns ninety degrees to face the passage ahead, where there's a wall. The camera goes dark for two steps, then comes back for a single frame from the same heading, and the passage ahead is now open. Then it's dark again, and the model has to answer two questions from memory: is the passage ahead open, and is the side passage open?

![The junction episode, the model's context, and the two questions](./junction.png)
_Figure 1: One development episode. The camera panel is what the model sees; the top-down map is only for the reader. The strip under the camera is the model's context: seven views from the turn, two dark steps, and the glimpse._

The wrong memory is planted on purpose, because the frames from before the dark gap come from a copy of the maze where the front gate is set the other way and the side gate is unchanged. Going into the glimpse, the model's memory of the front is wrong and its memory of the side is right, and the new frame only corrects the front. A good update fixes one answer and leaves the other alone.

For the side question to mean anything, the new frame can't leak it. A shadow, a corner seam or a few floor pixels would be enough for a network to cheat. So for every layout I rendered two worlds that differ only at the side gate and compared their front frames, and none of the 9,216 RGB values differ. I checked this on every layout in both test sets, and checked the other direction too: flipping the front gate always changes the front frame.

![Two worlds that differ only at the side passage produce identical front frames](./pixels.png)
_Figure 2: The two worlds look different when the agent faces the side and identical once it faces the front._

This gives a clean floor: if you read the new frame correctly and guess the side, you get both answers right half the time. Ignore the new frame and trust your memory, and you get none right, because the front is always wrong. A model that reliably beats 50% has to be combining the new frame with what it remembered from before the dark.

The models predict frames rather than labels, so I read their answers with a linear probe fitted on separate worlds where the true walls are known. After the glimpse I copy the model's state twice, and one copy waits in the dark to give the front answer while the other turns toward the side in the dark to give the side answer. The simulator then executes both decisions: enter a passage the model thinks is open, or wait at one it thinks is blocked. The collisions you'll see in the videos are those same answers played out, so they make the answers visible without adding new evidence.

## Two ways to update

Both models share one body: a small convolutional encoder, a two-layer causal Transformer over the last 16 steps, and a decoder. Each step in the context carries a number for how much of it was actually seen, which is zero in the dark.

When a confident frame comes in, a gate pushes down the attention the model pays to earlier steps. The two models differ only in how that gate decides. The full-reset model pushes every earlier step down by about 30 nats, which wipes them out of attention. The per-view model has a small network that decides, for each earlier step separately, how much the new frame supersedes it. I gave that network three inputs: a learned comparison of the two steps' contents, the change in heading and position between them (worked out from the agent's own movement commands), and how much the earlier step was observed. The idea was that it would learn to drop the views the new frame contradicts and keep everything else.

Both train for 3,000 updates on the same data, five times each from different seeds. Half of training is free exploration, and the other half is scripted clips that turn, go dark, and either stay or turn back, so that remembering an earlier view actually pays off in lower prediction error later. In 35% of those clips, the frames that faced within 45° of the returning view are swapped for frames from another clip, so the history disagrees with the new frame there and only there, which turns out to matter later in this post.

## Locking the test before looking

I settled every model, setting and scoring rule on a separate set of development mazes. Then I wrote the checkpoints, evaluation code and scoring rules into a manifest and hashed it before running a single test episode. There are two test sets of 128 layouts each, and each was run once. Every training run plays all 128 layouts, so each test-set number is out of 640 trials, and the confidence intervals come from resampling layouts.

The example episodes in this post and in the videos come from development mazes and were picked by rules I wrote down before the test, so none of them were chosen after seeing test results.

## What happened

If you only score the passage the new frame shows, the full reset looks like the better model. It gets the front right 97.7% and 95.3% of the time in the two test sets, against 85.3% and 82.7% for the per-view model. That's what you'd expect from a model that trusts the new frame completely.

Score both passages on the same trial and the order flips. The per-view model gets both right on 74.1% and 71.6% of trials. The full reset gets 47.8% and 48.3%, right at the floor. Its side answer doesn't depend on its history at all: when I made the remembered side view wrong instead of right, its side accuracy came out exactly the same.

| Test set 1 / test set 2 | Front right | Side right  | Both right  |
| :---------------------- | :---------- | :---------- | :---------- |
| Full reset              | 97.7 / 95.3 | 49.1 / 50.3 | 47.8 / 48.3 |
| Per-view gate           | 85.3 / 82.7 | 85.9 / 86.4 | 74.1 / 71.6 |

![Locked test results](./results.png)
_Figure 3: Both test sets, 640 trials per model each. The bottom panel counts how often the glimpse made a model lose a side answer it already had right._

The number I find clearest is what happens to a side answer the model already had. On trials where both models had the side right before the glimpse, the full reset lost it 162 times out of 323 in the first test set and 171 out of 341 in the second, so about half, while the per-view model lost it 4 and 6 times. I added this breakdown after the locked verdict, so read it as a description of the result and not as a pre-registered test.

Over all trials, the per-view model's gain in both-right accuracy was 26 points in the first set (95% interval 17 to 35) and 23 in the second (15 to 32), and all five training runs favored it in both sets.

One thing in the data shouldn't happen, and I'd rather point it out here than bury it. A glimpse with no side information shouldn't fix wrong side answers, but the per-view model turned 41 of its 123 wrong side answers into right ones in the first set. The probe that reads the side answer leans a little toward whatever the model currently believes about the front, so fixing the front drags some side answers along with it. It's a readout effect, and it means the side score isn't a perfectly clean measure of side memory.

I also trained two ablations of the per-view gate, one without the movement input and one without the content comparison. Without the movement input it corrects the front less often, and its both-right score drops to 63.3% and 62.7%. Without the content comparison it keeps the side less often and drops to 54.5% in both. Training was also noisy across seeds: one run without the comparison reached 76.6% and 71.9%, and one run without movement collapsed to 36.7%, below the floor.

![Both decisions executed in the simulator](./executed.png)
_Figure 4: The same history and the same glimpse given to both models, with their answers played out. The full-reset model drives into a side wall it had already seen. The per-view model waits at both blocked passages._

The episode in Figure 1 is one the per-view model gets wrong. It reads the open front correctly when the frame comes in, with a wall probability of 0.10, but on the very first dark step the old belief comes back (0.67) and it ends up waiting at a passage that's open.

## What the gate was actually doing

I built the per-view gate to compare stored views with the new frame, so I expected it to discount the ones the frame contradicts. To check, I measured the penalty it puts on each stored view right after the glimpse, averaged over 640 development trials. The penalty is measured in nats, and a penalty of $p$ multiplies a view's attention weight by $e^{-p}$ before normalizing, so 0.3 leaves a view with about three quarters of its weight, 3 cuts it to about 5%, and anything past 8 effectively removes it.

The old front view got a penalty of 21.4 when it was wrong. When I set things up so the old front view was right, it got 21.0. The gate drops the old front view whether or not the new frame disagrees with it, which means it isn't detecting contradiction at all.

The penalty tracks direction instead, falling off smoothly with the angle between a stored view and the glimpse: 21.4 for a view facing the same way, 8.9 at 15° away, 3.1 at 45°, and 0.3 for the side view at 90°.

![Gate penalty per stored view](./gate.png)
_Figure 5: How strongly the per-view gate discounts each stored view after the glimpse, by how far that view faced from the glimpse's heading. Development mazes, 640 trials._

The gate also depends on what the agent does next, because each step in the context carries the action taken at that step. If the agent is about to wait instead of turning toward the side, the side view's penalty goes from 0.3 to 3.2. It also depends on where the glimpse sits in the context, since training always put the returning frame in the same place. Move the glimpse one step earlier and side accuracy drops from 78.9% to 58.0%. Keep the shorter dark gap but add one more front frame, which puts the glimpse back in its usual spot, and it goes back to 78.9%. So side retention follows the glimpse's position in the context, and the length of the gap doesn't matter.

So the gate learned something close to "forget whatever the new frame is looking at". That's the inverse sensor model from occupancy-grid mapping, where a reading only updates the map cells inside the sensor's field of view (Elfes, 1989; Thrun et al., 2005). It's also what the 45° swap rule in my training data rewards, so in hindsight it shouldn't have surprised me as much as it did. The first version of the paper was titled "Revising Contradicted Beliefs Without Erasing Unseen Memories", and I changed the title after this audit.

## A rule with nothing to learn

If the gate is a direction rule, I should be able to write the rule by hand. The fixed rule discounts any stored view that faced within 45° of the new frame and leaves everything else alone. The rest of the model trains as usual, but the gate itself has nothing to learn. I compared it with the learned gate and two other baselines on the same 128 development mazes, five runs each.

| Development mazes    | Front right | Side right | Both right |
| :------------------- | :---------- | :--------- | :--------- |
| Fixed direction rule | 85.2        | 80.3       | 68.6       |
| Per-view gate        | 83.1        | 78.9       | 67.0       |
| Full reset           | 96.9        | 50.8       | 49.1       |
| Full reset, learned  | 97.7        | 49.8       | 48.6       |
| No gate              | 8.3         | 73.8       | 7.7        |

The fixed rule matched the learned gate, getting both answers right on 68.6% of trials against 67.0%. The difference of 1.6 points has a 95% interval running from 5.8 points in the rule's favor to 2.3 in the learned gate's, so there is no measurable gap between them.

![The fixed rule against the learned gate and the other baselines](./rule.png)
_Figure 6: Both answers right on the development mazes, five training runs each._

It also held up better when I changed the timing. With the glimpse one step early, the learned gate's side accuracy fell from 78.9% to 58.0% and the fixed rule's from 80.3% to 66.6%. At a 60° junction, where the glimpse also lands earlier, the learned gate fell to chance (47.8%) while the fixed rule kept 78.1%.

![Side accuracy when the timing shifts](./timing.png)
_Figure 7: Side accuracy for the learned gate and the fixed rule under the training timing, with the glimpse one step early, and at a 60° junction._

The fixed rule isn't better on every measure: played out as moves, it collided on 12.0% of runs against 7.2% for the learned gate, and it handled an occluder it had never seen better but moderate image noise worse.

I checked one more way the learned gate could be doing something the rule can't. With the glimpse kept at its usual position, I narrowed the angle between the side passage and the front. At 60° both keep the side at 75.6%, while at 45° and 30° the fixed rule discards the side view by construction and drops to 50%. The learned gate barely penalizes the side view at those angles, but its side accuracy drops anyway, to 55.3% and 51.6%, and every gated model's front accuracy drops there too. Those layouts are just outside what the models learned, and I couldn't find a case where the content comparison did something the rule couldn't.

The other two baselines failed in the ways I expected. With no gate at all, the model gets the front right only 8.3% of the time, because the old front view comes back as soon as it's dark again, so some kind of gate is needed for a correction to survive the dark. And the full reset whose strength was learned end to end could have settled on a partial reset. It learned a full one anyway, with a confidence of 0.94 on clean frames and 0.09 on blank ones, and landed at the floor.

## Where it breaks

The per-view model also keeps side memories that have gone wrong. In a second arm of the locked test, the remembered side view was wrong, because the side had changed while the agent wasn't looking. The per-view model held on to the old answer and got the side right on only 13.6% and 18.4% of trials. The full reset stayed at 49% and 50%, since its side answer ignores memory either way. Whether keeping unseen memories helps depends on whether the parts of the world you aren't looking at tend to stay put.

![The per-view model keeps a wrong side memory](./stale.png)
_Figure 8: Locked test, second arm. The remembered side view was wrong, and the glimpse shows nothing about the side._

Two glimpses in a row turned out worse than one: when the agent looked at the front, then the side, then went dark again, the per-view model got both right on only 33.1% and 35.0%, below the floor, even though it had just seen both passages. This isn't specific to the per-view gate, since every model trained on this curriculum landed between 33% and 39%, including the full reset. Training clips only ever had one returning frame, in one position, so a second glimpse is outside anything these models saw.

The models also rarely make this kind of mistake on their own. Without the planted wrong memory, the per-view model made its own front error while still holding the side on 5 of 640 trials in the first set and 11 in the second. That's too few to say whether any of this helps during ordinary exploration.

And when the whole task is the corridor in front of you, a full reset is the safer update. In a test where the agent drives a single corridor and each step changes what it sees next, swapping in another maze's history lowered the per-view model's success from 85.7% to 83.8% in the first set and from 83.4% to 82.0% in the second, while the full reset showed no drop.

## What I'd take from this

On this junction, a gate on each stored view keeps the unseen side passage on most trials and a full reset doesn't. The gate gets there by tracking which way each stored view faced, and a hand-written rule that does the same thing works as well.

Beyond this project, I'd keep one evaluation habit: when you check a world model after it updates on new evidence, also check what it now believes about the parts of the world the new evidence couldn't show. Here, that one extra question reversed which of two models looked better, and then made it obvious what the better one was doing.

There's a lot this doesn't show, starting with scale: it's one junction with two yes-or-no facts, a 64×48 camera and a 16-step context. Each model has five training runs, and the intervals cover new layouts for those runs, not new training runs. The answers go through a linear probe that leaks a little between front and side. The fixed rule and the no-gate model were trained after the locked test, so they were only ever compared on development mazes. No model generalized to side passages closer than 60° to the front, so I still don't know whether a learned gate can discount by content. And the paper is a preprint that hasn't been peer reviewed.

The next study in the same project asks a related question: whether what a model imagines while it can't see biases what it believes once it can see again.

The paper, with every table and the full method: [doi.org/10.5281/zenodo.25075704](https://doi.org/10.5281/zenodo.25075704).

---

### References

- Alchourrón CE, Gärdenfors P, Makinson D. On the logic of theory change: partial meet contraction and revision functions. _Journal of Symbolic Logic_ 50(2), 510 to 530 (1985).
- Chaplot DS, Gandhi D, Gupta S, Gupta A, Salakhutdinov R. Learning to explore using active neural SLAM. ICLR (2020).
- Elfes A. Using occupancy grids for mobile robot perception and navigation. _IEEE Computer_ 22(6), 46 to 57 (1989).
- Eslami SMA, et al. Neural scene representation and rendering. _Science_ 360(6394), 1204 to 1210 (2018).
- Hafner D, Pasukonis J, Ba J, Lillicrap T. Mastering diverse control tasks through world models. _Nature_ 640(8059), 647 to 653 (2025).
- Parisotto E, Salakhutdinov R. Neural Map: structured memory for deep reinforcement learning. ICLR (2018).
- Pasukonis J, Lillicrap TP, Hafner D. Evaluating long-term memory in 3D mazes. arXiv (2022).
- Thrun S, Burgard W, Fox D. _Probabilistic Robotics_. MIT Press (2005).
- Xiao Z, et al. WorldMem: long-term consistent world simulation with memory. NeurIPS (2025).
