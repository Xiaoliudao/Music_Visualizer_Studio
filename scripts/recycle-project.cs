using System;
using System.IO;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using Microsoft.Win32;

public static class VisualizerRecycle
{
    [ComImport, Guid("947AAB5F-0A5C-4C13-B4D6-4BF7836FC9F8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IFileOperation
    {
        void Advise(); void Unadvise(); void SetOperationFlags(uint flags);
        void SetProgressMessage(); void SetProgressDialog(); void SetProperties(); void SetOwnerWindow();
        void ApplyPropertiesToItem(); void ApplyPropertiesToItems();
        void RenameItem(); void RenameItems(); void MoveItem(); void MoveItems(); void CopyItem(); void CopyItems();
        void DeleteItem(IntPtr item, IntPtr sink);
        void DeleteItems(); void NewItem(); void PerformOperations();
        [return: MarshalAs(UnmanagedType.Bool)] bool GetAnyOperationsAborted();
    }

    [StructLayout(LayoutKind.Sequential, Pack=8)]
    private struct BinInfo
    {
        public uint Size;
        public long Bytes;
        public long Count;
    }

    [DllImport("shell32.dll", CharSet=CharSet.Unicode)]
    private static extern int SHQueryRecycleBin(string root, ref BinInfo info);
    [DllImport("shell32.dll", CharSet=CharSet.Unicode)]
    private static extern int SHCreateItemFromParsingName(string path, IntPtr context, ref Guid iid, out IntPtr item);

    public static void Run(string library, string target)
    {
        library = Path.GetFullPath(library).TrimEnd(Path.DirectorySeparatorChar);
        target = Path.GetFullPath(target).TrimEnd(Path.DirectorySeparatorChar);
        if (!String.Equals(Path.GetDirectoryName(target), library, StringComparison.OrdinalIgnoreCase) ||
            !Directory.Exists(target))
            throw new IOException("The target is not a direct project directory.");

        for (DirectoryInfo parent = new DirectoryInfo(target); parent != null; parent = parent.Parent)
            RejectReparse(parent.FullName);
        var folders = new Stack<string>();
        folders.Push(target);
        while (folders.Count > 0)
        {
            foreach (string entry in Directory.EnumerateFileSystemEntries(folders.Pop()))
            {
                var attributes = RejectReparse(entry);
                if ((attributes & FileAttributes.Directory) != 0) folders.Push(entry);
            }
        }

        string drive = Path.GetPathRoot(target);
        var bin = new BinInfo { Size = (uint)Marshal.SizeOf(typeof(BinInfo)) };
        if (new DriveInfo(drive).DriveType != DriveType.Fixed || SHQueryRecycleBin(drive, ref bin) != 0)
            throw new IOException("The volume does not provide an accessible Windows Recycle Bin.");
        foreach (string key in new[] {
            @"Software\Microsoft\Windows\CurrentVersion\Policies\Explorer",
            @"Software\Microsoft\Windows\CurrentVersion\Explorer\BitBucket"
        })
        {
            using (RegistryKey options = Registry.CurrentUser.OpenSubKey(key))
                if (options != null && (Convert.ToInt32(options.GetValue("NoRecycleFiles", 0)) != 0 ||
                    Convert.ToInt32(options.GetValue("NukeOnDelete", 0)) != 0))
                    throw new IOException("Windows policy disables recycling.");
        }

        Guid shell = new Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE");
        IntPtr item;
        Marshal.ThrowExceptionForHR(SHCreateItemFromParsingName(target, IntPtr.Zero, ref shell, out item));
        var operation = (IFileOperation)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("3AD05575-8857-4850-9277-11B85BDB8E09")));
        try
        {
            // RecycleOnDelete, EarlyFailure, NoErrorUI, Silent and WantNukeWarning.
            operation.SetOperationFlags(0x00080000 | 0x00100000 | 0x0400 | 0x0004 | 0x4000);
            operation.DeleteItem(item, IntPtr.Zero);
            operation.PerformOperations();
            if (operation.GetAnyOperationsAborted() || Directory.Exists(target))
                throw new IOException("Windows aborted the recycle operation. Check file locks, permissions and Recycle Bin capacity.");
        }
        finally
        {
            Marshal.Release(item);
            Marshal.FinalReleaseComObject(operation);
        }
    }

    private static FileAttributes RejectReparse(string path)
    {
        var attributes = File.GetAttributes(path);
        if ((attributes & FileAttributes.ReparsePoint) != 0)
            throw new IOException("The project contains a reparse point: " + path);
        return attributes;
    }
}
