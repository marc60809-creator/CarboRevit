// LEED Carbon RVT -> IFC exporter (Revit 2024 add-in) for the carbon viewer.
//
// Does NOTHING in normal Revit sessions. It only acts when Revit is started by
// ifc_viewer/serve.ps1 with one of these environment variables:
//
//   LC_RVT_SERVICE = <queue folder>   (warm mode, used by the viewer)
//       Revit stays open (minimized) and processes job files "<id>.job" dropped
//       into the queue folder, one at a time. It writes "ready" (heartbeat) in the
//       queue folder and exits by itself after IdleMinutes without a job.
//   LC_RVT_JOB = <job file>           (one-shot mode: process one job, then exit)
//
// Job file (UTF-8, key=value lines): in, out, done, status. For each job it:
//   1. opens the .rvt in the background (detached, no UI, never saved),
//   2. exports IFC 2x3 with base quantities using Revit's own IFC exporter,
//   3. writes "ok" (or "error: ...") to the done file and closes the model.
// Written for the C# 5 compiler that ships with .NET Framework (no newer syntax).
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using Autodesk.Revit.ApplicationServices;
using Autodesk.Revit.DB;
using Autodesk.Revit.DB.Events;
using Autodesk.Revit.UI;
using Autodesk.Revit.UI.Events;

namespace LeedCarbon
{
    public class ExporterApp : IExternalApplication
    {
        public const string Version = "2"; // bump when the export changes (invalidates the viewer's cache)
        private const int IdleMinutes = 20;

        // one-shot mode
        private Dictionary<string, string> _job;

        // service mode
        private string _queue;
        private ExternalEvent _event;
        private QueueHandler _handler;
        private Timer _timer;
        private DateTime _lastActivity = DateTime.Now;
        private DateTime _lastBeat = DateTime.MinValue;

        [DllImport("user32.dll")]
        private static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr w, IntPtr l);

        public Result OnStartup(UIControlledApplication application)
        {
            string queue = Environment.GetEnvironmentVariable("LC_RVT_SERVICE");
            string jobPath = Environment.GetEnvironmentVariable("LC_RVT_JOB");
            if (!string.IsNullOrEmpty(queue))
            {
                _queue = queue;
                Directory.CreateDirectory(_queue);
                _handler = new QueueHandler(this);
                _event = ExternalEvent.Create(_handler);
                application.DialogBoxShowing += OnDialog;
                application.ControlledApplication.FailuresProcessing += OnFailures;
                application.ControlledApplication.ApplicationInitialized += delegate(object s, ApplicationInitializedEventArgs e)
                {
                    _lastActivity = DateTime.Now;
                    Heartbeat(true);
                    _timer = new Timer(Tick, null, 1000, 1000);
                };
                return Result.Succeeded;
            }
            if (string.IsNullOrEmpty(jobPath) || !File.Exists(jobPath)) return Result.Succeeded; // normal session

            _job = ReadJob(jobPath);
            application.DialogBoxShowing += OnDialog;
            application.ControlledApplication.FailuresProcessing += OnFailures;
            application.ControlledApplication.ApplicationInitialized += OnInitializedOneShot;
            WriteText(_job["status"], "starting");
            return Result.Succeeded;
        }

        public Result OnShutdown(UIControlledApplication application)
        {
            if (_timer != null) _timer.Dispose();
            if (_queue != null) { try { File.Delete(Path.Combine(_queue, "ready")); } catch { } }
            return Result.Succeeded;
        }

        // ------------------------------------------------------------ helpers
        internal static Dictionary<string, string> ReadJob(string path)
        {
            var d = new Dictionary<string, string>();
            foreach (string line in File.ReadAllLines(path, Encoding.UTF8))
            {
                int i = line.IndexOf('=');
                if (i > 0) d[line.Substring(0, i).Trim()] = line.Substring(i + 1).Trim();
            }
            return d;
        }

        internal static void WriteText(string path, string text)
        {
            try { File.WriteAllText(path, text, new UTF8Encoding(false)); } catch { }
        }

        private void OnDialog(object sender, DialogBoxShowingEventArgs e)
        {
            try { e.OverrideResult(1); } catch { } // IDOK / first button
        }

        private void OnFailures(object sender, FailuresProcessingEventArgs e)
        {
            FailuresAccessor fa = e.GetFailuresAccessor();
            foreach (FailureMessageAccessor m in fa.GetFailureMessages())
            {
                if (m.GetSeverity() == FailureSeverity.Warning) fa.DeleteWarning(m);
            }
            e.SetProcessingResult(FailureProcessingResult.Continue);
        }

        // Open + export one job. Returns "ok" or "error: ...". Always closes the model.
        internal static string RunJob(Application app, Dictionary<string, string> job)
        {
            Document doc = null;
            try
            {
                string input = job["in"];
                string output = job["out"];
                BasicFileInfo info = BasicFileInfo.Extract(input);
                int fileYear;
                if (int.TryParse(info.Format, out fileYear) && fileYear > int.Parse(app.VersionNumber))
                    throw new Exception("The file was saved with Revit " + info.Format + "; Revit " + app.VersionNumber + " cannot open newer files.");

                WriteText(job["status"], "opening");
                ModelPath mp = ModelPathUtils.ConvertUserVisiblePathToModelPath(input);
                OpenOptions oo = new OpenOptions();
                oo.Audit = false;
                if (info.IsWorkshared) oo.DetachFromCentralOption = DetachFromCentralOption.DetachAndPreserveWorksets;
                doc = app.OpenDocumentFile(mp, oo);
                if (doc == null) throw new Exception("Revit could not open the file.");

                WriteText(job["status"], "exporting");
                IFCExportOptions opt = new IFCExportOptions();
                opt.FileVersion = IFCVersion.IFC2x3CV2;
                opt.ExportBaseQuantities = true;
                opt.WallAndColumnSplitting = false;
                opt.SpaceBoundaryLevel = 0;
                opt.AddOption("ExportInternalRevitPropertySets", "false");
                opt.AddOption("ExportMaterialPsets", "true");

                bool exported;
                using (Transaction t = new Transaction(doc, "LEED carbon IFC export"))
                {
                    t.Start();
                    exported = doc.Export(Path.GetDirectoryName(output), Path.GetFileName(output), opt);
                    t.RollBack(); // never modify the model
                }
                if (!exported || !File.Exists(output)) throw new Exception("Revit's IFC exporter did not produce a file.");
                return "ok";
            }
            catch (Exception ex)
            {
                return "error: " + ex.Message;
            }
            finally
            {
                try { if (doc != null) doc.Close(false); } catch { }
                WriteText(job["status"], "finished");
            }
        }

        // ------------------------------------------------------------ one-shot mode
        private void OnInitializedOneShot(object sender, ApplicationInitializedEventArgs e)
        {
            Application app = sender as Application;
            WriteText(_job["done"], RunJob(app, _job));
            try
            {
                new UIApplication(app).PostCommand(RevitCommandId.LookupPostableCommandId(PostableCommand.ExitRevit));
            }
            catch { }
        }

        // ------------------------------------------------------------ service mode
        private void Heartbeat(bool force)
        {
            if (!force && (DateTime.Now - _lastBeat).TotalSeconds < 5) return;
            _lastBeat = DateTime.Now;
            WriteText(Path.Combine(_queue, "ready"), Process.GetCurrentProcess().Id + " " + DateTime.Now.ToString("o") + " v" + Version);
        }

        internal string NextJobFile()
        {
            try
            {
                return Directory.GetFiles(_queue, "*.job").OrderBy(f => File.GetCreationTimeUtc(f)).FirstOrDefault();
            }
            catch { return null; }
        }

        internal void Touch() { _lastActivity = DateTime.Now; }

        // Timer thread: wake Revit (via the external event) when a job is waiting or it is time to exit.
        private void Tick(object state)
        {
            try
            {
                Heartbeat(false);
                if (_handler.Busy) { _lastActivity = DateTime.Now; return; }
                bool hasJob = NextJobFile() != null;
                bool idleExit = !hasJob && (DateTime.Now - _lastActivity).TotalMinutes > IdleMinutes;
                if (!hasJob && !idleExit) return;
                _handler.ExitRequested = idleExit;
                _event.Raise();
                // Nudge Revit's message loop so the event runs even with no mouse/keyboard input.
                IntPtr h = Process.GetCurrentProcess().MainWindowHandle;
                if (h != IntPtr.Zero) PostMessage(h, 0 /* WM_NULL */, IntPtr.Zero, IntPtr.Zero);
            }
            catch { }
        }
    }

    // Runs inside Revit's API context when the external event is raised.
    public class QueueHandler : IExternalEventHandler
    {
        private readonly ExporterApp _owner;
        public volatile bool Busy;
        public volatile bool ExitRequested;

        public QueueHandler(ExporterApp owner) { _owner = owner; }

        public void Execute(UIApplication uiapp)
        {
            if (ExitRequested)
            {
                try { uiapp.PostCommand(RevitCommandId.LookupPostableCommandId(PostableCommand.ExitRevit)); } catch { }
                return;
            }
            Busy = true;
            try
            {
                string jobFile;
                while ((jobFile = _owner.NextJobFile()) != null)
                {
                    string running = Path.ChangeExtension(jobFile, ".running");
                    try { File.Move(jobFile, running); } catch { continue; } // cancelled or taken
                    Dictionary<string, string> job = ExporterApp.ReadJob(running);
                    string result = ExporterApp.RunJob(uiapp.Application, job);
                    ExporterApp.WriteText(job["done"], result);
                    try { File.Delete(running); } catch { }
                    _owner.Touch();
                }
            }
            finally { Busy = false; }
        }

        public string GetName() { return "LEED Carbon RVT export queue"; }
    }
}
