# How to use My Data Sheet

## 1. The one page version

Everything you need is on this page.

**To start.** Open the app. Click **Reconnect to your saved documents** (or **Choose a
different folder**) and pick a folder on your computer - a new folder called
`My Data Sheet` inside your Documents is a good place. The app needs
Chrome, Edge, Opera or Arc for this. If it cannot choose a folder, it saves
inside the browser instead and still works - see section 4.

**To make a document.** Click **+ New document**. Give it a title, then choose a
template or a blank page. Every change you make from now on is saved for you.

**To add columns.** Click **Design columns** in the toolbar. Add a column, give it a
name, and choose what goes in it:

| Type | Use it for | Adds up at the bottom? |
|---|---|---|
| Text | Descriptions, names, notes | No |
| Date | Any day, or words like `July 2026` | No |
| Amount | Money: salaries, fuel, maintenance | Yes, and into the grand total |
| Quantity | A number like litres or trips | Yes, kept out of the grand total |
| Pick from list | One saved word chosen from a list | No |
| Pick several from list | One box holding several words | No |

Money and quantity boxes ignore anything that is not a number, so a note in the
wrong place cannot break your totals.

**To type rows.** Fill in the row along the top and press **Add row** or the
`Enter` key. Two boxes below the row save you work: **Keep the same date for the
next row**, so today's date stays for the whole day, and **Repeat the previous
row's words**, so the same driver and truck fill themselves in for every trip
of that trip. Untick either one if it gets in the way.

**To fix a mistake.** The app asks before it deletes a row, and a deleted row can
be put straight back with **Undo the delete**. Older copies of the whole document are kept
in the `_history` folder - click **Restore an earlier version** to bring one
back.

**To save a copy.** Click **⬇ Export PDF** for a file, or **🖨 Print** for paper. The
PDF has your title at the top, the totals at the bottom and a page number on
every page.

**To bring in a file you already have.** Click **Import PDF or Excel** and pick
the file. A PDF made by this app comes back as the same table. An Excel file
(`.xlsx`) with headings and rows comes in as it is. A fuel supplier's monthly
**ledger account** in Excel (the Mount Meru statement, for example) is turned
into one row for every fuel sale - Date, Truck Number, Fuel Station, Litre,
Price, Amount - with truck numbers tidied (`T680 EBU/0175` becomes `T680EBU`)
and the opening balance, bank payments and closing balance left out. Before you
press **Import document** the app shows the fuel total, checks it against the
ledger's closing balance, and lists any truck number that looks mistyped so
you can correct it afterwards. Nothing is changed without you seeing it.

**To put several files into one document.** Pick more than one file in the same
window (hold `Ctrl`, or `Cmd` on a Mac, while clicking), or click
**+ Add another file** after the first one was read. Files with the same headings
become one document, in date order if you like. The app tells you when a file
does not fit with the others, and when the same rows are in more than one file,
so nothing is counted twice without you knowing.

**To make a sheet from chat screenshots.** Click **Read screenshots** and pick all
the pictures of the chat at once. The app reads the messages and makes a
**Total expenses** sheet of them: the truck, the driver, what it was for, the
amount, the litres, and the day from the message after it (`Tarehe 7`). It
follows `Pay him 60,000/=` and `andika 90,000/= na co 110,000/=`, and takes the
amount from a picture of a calculator or a message of the bank beside it.

Before the document is made you see every row and can correct it. A yellow row
needs a closer look: it says why, and shows that piece of the screenshot. Always
compare the amounts with your messages. Photographs of paper receipts cannot be
read, so type those amounts in. For the best result, do not cut a message in
half at the edge of a screenshot. The pictures are read on your own computer and
are never sent anywhere.

**To make the transport report of a month.** On the home page, under **Organize
documents**, click **Report from a message**. Paste the message with the number of
trips of every truck and click **Read the message**. It can be written like this:

```
Number of trips for December
1. Truck no T 111 AAA
three trips
2. Truck no T 222 BBB
a) One trip to Dodoma
b) Six trips to dsm
Total 7 trips
Total trips 10
```

The app fills in the drivers from your newest earlier report, and checks the
counting for you. It tells you when the totals in the message are not what the
trips add up to, when a number in the list is skipped, when a truck is there twice,
and when a truck of last month is missing. You have to look at these before the
report can be made. When two drivers shared a truck, it asks who made the trips.

For an accurate report, ask for the place **and the cargo** of every trip: `three
trips of maize from Njombe`, `six trips of spirit to dsm`. Trips without a cargo can
be given one in the list with **Cargo?**. Without a list you can use screenshots of
the mileage requests; each `mileage for trip to ...` is counted as one trip, so a
trip nobody asked mileage for is missing.

**To make a new document out of your transport reports.** On the home page, under
**Organize documents**, pick a format:

- **Trips by cargo** - the maize, molasses and spirit trips of every driver, with
  a total for each month and a total of all months at the end.
- **Trips of one driver** - everything one driver did, month by month.

Under **Which location?** you can keep only the trips to one or more places, such
as Nairobi or Dodoma; the number beside a place is how many trips went there. The
places come from the descriptions in your reports. A trip `From Moshi To Dar es
Salaam` belongs to Dar es Salaam, and `Maize From Njombe` belongs to Njombe,
because no other place is written. With a location chosen, trips that do not say
what was carried get a column **Other**.

Transport reports that are already in the app are listed. Click **+ Add PDF or
Excel files** for the others; you can pick all the months at once. The month
comes from the title, and you can correct it. When one month has two different
reports, the app shows what is different and asks which one is right. A trip that
does not say what was carried, such as `Trip to Dar es Salaam`, is not counted as
a cargo unless you choose one for it. If you imported a transport report into the
app before this was added, import its PDF again: older imports could put a trip
under the wrong driver.

**To make a drivers list from screenshots.** Click **Read screenshots** in the same
way. When drivers are named in the messages, you can choose **Drivers list** instead
of **Expenses sheet**. Every driver is there once, with the truck, the fullest name
and the phone number. A number of somebody else, such as `Pay to ...` or `Send money
to ...`, is not given to the driver; the box stays empty and the app says whose
number it saw. A screenshot of a plain list (`T 111 AAA  Juma Ali  0700 000 001`)
works too.

**To keep it safe.** Put the folder you chose in Google Drive, OneDrive or
Dropbox and your documents follow you to the other computer. Click **Back up
everything** on the home page for a single file you can keep as a spare.

---

## 2. Things that save you time

**Typing the same value again?** Start typing a value the app has not seen
before and it offers what you used before. `T537EER` brings up **Did you mean
T537 EBR?** - click **Use T537 EBR** and the box is filled in.

**Typing numbers with commas.** Type `405200`, `405,200` or `405.50` - the box shows
`405,200` as you go, and all three add up the same. Anything that is not a
number is ignored, so a total can never come out broken.

**One row, several trucks.** Use a **Pick several from list** column. A row can then
hold `T537 EBR, T715 EQQ, T123 ABC` together, and the amount columns on that
line still add up as one amount.

**Filling in a truck's driver?** In **Design columns**, tick **Fill this
automatically from a saved list** on the `Driver Name` column, then choose
**Trucks** and **Driver Name**. Now choosing a truck fills in the driver by
itself. Do the same for `Phone Number`, and both fill in at once. New trucks you
type are added to the list as you go.

**A long list of trucks or drivers?** Click **Manage lists** on the home page.
Add them once there and every document can use them.

**Repeating words down a column?** Turn on **Group rows**. A word repeated on
the lines below it is shown once, the money underneath is still added up, and
the PDF prints the same tidy way.

**Lost in a long sheet?** Use **Find rows** in the toolbar: pick a truck, a driver or
a date and only those lines show. **Show rows in date order** puts the oldest or
newest first. Neither one changes the order in your file.

**Rows in the wrong place?** Tick the boxes in front of the rows, then click
**↑ Move up** or **↓ Move down**. Several rows move together. This does change the
order in your file.

**A total for every month?** In **Design columns**, tick **Show a total each time
this changes** on the month or date column. Rows of the same month must be under
each other.

**A report in date order?** Tick **Export in date order**. The PDF and the printed
page then start with the oldest date, and your own order on screen stays as it
is. A row without a date stays under the row above it.

---

## 3. Reading the small signs

| What you see | What it means |
|---|---|
| `Ready` (grey) | Nothing has changed yet. |
| `Saving…` (amber) | A row was typed and is being written. |
| `Saved ✓ 10:42` (green) | Everything is written. Nothing to do. |
| `Not saved — see the red message` (red) | Something went wrong writing. The message on the screen says what. |
| `Not in your folder yet — it will go up when you reconnect` | The folder is not connected. See section 4. Nothing is lost. |
| `Folder not connected` on a red badge | The app cannot reach the folder. Click **Reconnect to your saved documents**. |
| `This document changed somewhere else` | Somebody, or another computer, changed it. Choose which version to keep. |

---

## 4. Which browsers work, and what to do about it

Your files are saved as normal files inside a folder you choose. Only some
browsers allow a website to use a folder. That is the browser's rule, not
something the app can change.

| Browser | Choose a folder | Where data is saved | Offline |
|---|---|---|---|
| Chrome - Windows, Mac, Linux, Android | Yes | Your folder | Yes |
| Edge - Windows, Mac | Yes | Your folder | Yes |
| Opera, Arc, Brave | Yes | Your folder | Yes |
| Firefox - any computer | No | Inside the browser | Yes |
| Safari - Mac and iPhone | No | Inside the browser | Partly |
| Any browser on iPhone | No | Inside the browser | Partly |

**If you use Firefox or Safari**, the app still works. The badge says
`Saved in this browser` and everything is stored inside the browser. It is fast
and safe from crashes, but remember three things:

- the files live only on this device and this browser;
- clearing the browser's data deletes them;
- they are not shared with another computer or another browser.

So click **Back up everything** on the home page from time to time, keep the file,
and use **Restore from backup** to put it back. On a phone, the same advice
applies.

**If you must use another computer too**, use Chrome or Edge and a folder in
Google Drive, OneDrive or Dropbox.

**As an installed app.** Chrome, Edge and Opera can install the site as an app
with its own window and desktop icon. In Chrome, click the install icon in the
address bar, or use the menu: **Cast, save and share → Install page as app**.
Once installed it opens and works with no internet. On iPhone, use
**Share → Add to Home Screen**; it will open with no internet but, like Safari,
keeps its files inside the browser.

**A note on shared computers.** Anyone using the same browser profile on the
same computer can get at what the app saved in the browser. Your folder is not
like that - it is only as open as that folder is.

---

## 5. If something looks wrong

| Problem | What to try |
|---|---|
| The badge says `Folder not connected` | Click **Reconnect to your saved documents** in the banner or on the home page, and pick the folder again. |
| A document is missing | Check the folder on your computer. The app reads the folder again every few seconds, so fix whatever is wrong with the file and it will appear. |
| A file was changed somewhere else | The app will not choose for you. Open the two versions and keep the right one, or take one from **Restore an earlier version**. |
| Totals look wrong | Money and quantity are added separately, and only `Money` columns go into the grand total. Check the column type in **Design columns**. |
| A total looks like `NaN` | Tell us - it is a bug, and it should not be possible. Empty boxes are ignored. |
| The PDF is missing a row | It prints what the table is showing. Set **Find rows** back to **All** first. |
| The app looks out of date after I changed the code | Close every tab of the app and open it again. |
| I want to start again | Delete the documents you do not want, either in the app or in your folder. Both places are cleaned up. |

---

## 6. Where your files are, in one picture

```
Your folder                     <- you choose this, e.g. Documents/Data Sheet
├── TOTAL EXPENSES OF KBL TRUCKS SEPTEMBER.json   one document
├── EXPENSES.json                              another document
├── _lists.json                 the values used by your lists
└── _history/                   the last five older copies of each document
```

Every file is plain text, so you can look inside it, copy it, or move it
somewhere else whenever you like. Nothing is locked up in this app.